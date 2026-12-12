import type { CheckState, WorkItem } from './dashboard-types.js';

export const MAX_WORK_ITEMS = 200;
export const MAX_TITLE_LENGTH = 300;
export const MAX_BRANCH_LENGTH = 255;
const MAX_URL_LENGTH = 2048;
const MAX_LABELS = 100;
const MAX_CHECKS = 500;

// Strenger als nötig: weder Owner noch Name beginnen mit "-" oder "." (keine Option, kein "..").
// Absichtlich werden dadurch auch legitime Repos wie `owner/.github` abgelehnt.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const BRANCH = /^(?:feat|fix|docs|chore|test)\/([1-9][0-9]{0,8})-[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
// Steuerzeichen (Cc: C0, DEL, C1), Formatzeichen (Cf: Bidi, Zero-Width, U+00AD, U+FEFF …)
// Zeilen-/Absatztrenner (Zl, Zp: U+2028/U+2029), Private Use (Co), einzelne Surrogate (Cs)
// sowie unsichtbar darstellbare Füller: Hangul-Füller (U+115F, U+3164, U+FFA0) und Braille-Leerzeichen (U+2800).
// Default_Ignorable_Code_Point deckt weitere unsichtbare Zeichen ab (U+034F, U+1160, Variation Selectors
// U+FE00-FE0F und U+E0100-E01EF, U+180B-180D, U+2065). Hinweis: Das entfernt auch U+FE0F und ZWJ, einzelne
// Emoji bleiben lesbar, Emoji-Sequenzen werden für die Anzeige in ihre Bestandteile zerlegt.
const UNSAFE_TEXT_CHARS =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}\u115F\u3164\uFFA0\u2800]/gu;

// Gleiche Zeichenklasse ohne `g`-Flag, damit `test` ohne Zustand arbeitet.
const UNSAFE_TEXT_TEST = new RegExp(UNSAFE_TEXT_CHARS.source, 'u');

type Kind = WorkItem['kind'];

/** Geprüfter Eintrag, inklusive Feldern, die nur für die Zuordnung nötig sind. */
export interface ParsedEntry {
  item: WorkItem;
  /** Namen aller Labels (nur Issues) */
  labels: string[];
  /** Branch (nur PRs) */
  headRefName: string | null;
  isCrossRepository: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Prüft das Format `owner/name` (Schutz vor Argument-Injection beim `gh`-Aufruf). */
export function isValidRepo(repo: unknown): repo is string {
  return typeof repo === 'string' && REPO.test(repo);
}

/**
 * Prüft, dass `url` genau auf das Issue bzw. den PR `number` in `repo` zeigt:
 * kanonische Form (`new URL(url).href === url`), https, Host github.com, kein
 * Benutzer/Passwort/Port/Query/Fragment, exakter Pfad. `<owner>/<repo>` wird ohne
 * Beachtung der Groß-/Kleinschreibung verglichen, der Rest des Pfads exakt.
 */
export function isGithubItemUrl(url: unknown, repo: string, kind: Kind, number: number): boolean {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || !isValidRepo(repo)) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const prefix = `/${repo}/`;
  const rest = `${kind === 'issue' ? 'issues' : 'pull'}/${String(number)}`;
  return (
    parsed.href === url &&
    !url.includes('?') &&
    !url.includes('#') &&
    parsed.protocol === 'https:' &&
    parsed.hostname === 'github.com' &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.port === '' &&
    parsed.pathname.length === prefix.length + rest.length &&
    parsed.pathname.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase() &&
    parsed.pathname.slice(prefix.length) === rest
  );
}

/** Prüft, ob `value` Steuer-, Format-, Trenner- oder andere unsichtbare Zeichen enthält. */
export function containsUnsafeText(value: string): boolean {
  return UNSAFE_TEXT_TEST.test(value);
}

/**
 * Entfernt Steuer-, Format- und unsichtbare Trennzeichen und kürzt danach auf `maxLength` Zeichen.
 * Ist das Ergebnis leer, wird `''` zurückgegeben; Aufrufer verwerfen dann den Eintrag.
 */
export function sanitizeDisplayText(value: string, maxLength: number): string {
  const cleaned = value.replace(UNSAFE_TEXT_CHARS, '');
  return Array.from(cleaned.slice(0, maxLength * 2))
    .slice(0, maxLength)
    .join('')
    .trim();
}

function parseNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function parseDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40 || !ISO_DATE.test(value)) {
    return null;
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    return null;
  }
  // Round-Trip: `Date.parse` rollt unmögliche Tage (z. B. 2026-02-30) still auf den Folgemonat.
  const offset = /([+-])(\d{2}):(\d{2})$/.exec(value);
  const shift =
    offset === null
      ? 0
      : (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000;
  return new Date(time + shift).toISOString().slice(0, 10) === value.slice(0, 10) ? value : null;
}

/** Gemeinsame Prüfung der Felder von Issues und PRs; `null` = Eintrag verwerfen. */
function parseBase(
  raw: unknown,
  repo: string,
  kind: Kind,
): { record: Record<string, unknown>; item: WorkItem } | null {
  if (!isRecord(raw)) {
    return null;
  }
  const number = parseNumber(raw['number']);
  const updatedAt = parseDate(raw['updatedAt']);
  const url = raw['url'];
  if (number === null || updatedAt === null || typeof raw['title'] !== 'string') {
    return null;
  }
  const title = sanitizeDisplayText(raw['title'], MAX_TITLE_LENGTH);
  if (title === '' || typeof url !== 'string' || !isGithubItemUrl(url, repo, kind, number)) {
    return null;
  }
  return { record: raw, item: { kind, number, title, url, checks: 'none', updatedAt } };
}

function parseLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const names: string[] = [];
  for (const label of raw.slice(0, MAX_LABELS) as unknown[]) {
    if (isRecord(label) && typeof label['name'] === 'string' && label['name'].length <= 100) {
      names.push(label['name']);
    }
  }
  return names;
}

function assertRepo(repo: string): void {
  if (!isValidRepo(repo)) {
    throw new TypeError('Invalid repository name');
  }
}

function entriesOf(json: unknown): unknown[] {
  return Array.isArray(json) ? (json.slice(0, MAX_WORK_ITEMS) as unknown[]) : [];
}

/** Wie `parseGhIssues`, behält aber die Labels für die Zuordnung. */
export function parseIssueEntries(json: unknown, repo: string): ParsedEntry[] {
  assertRepo(repo);
  const result: ParsedEntry[] = [];
  for (const raw of entriesOf(json)) {
    const base = parseBase(raw, repo, 'issue');
    if (base !== null) {
      result.push({
        item: base.item,
        labels: parseLabels(base.record['labels']),
        headRefName: null,
        isCrossRepository: false,
      });
    }
  }
  return result;
}

/** Wie `parseGhPullRequests`, behält aber Branch und Fork-Kennzeichen für die Zuordnung. */
export function parsePullRequestEntries(json: unknown, repo: string): ParsedEntry[] {
  assertRepo(repo);
  const result: ParsedEntry[] = [];
  for (const raw of entriesOf(json)) {
    const base = parseBase(raw, repo, 'pr');
    if (base === null) {
      continue;
    }
    const { record, item } = base;
    item.checks = summarizeChecks(record['statusCheckRollup']);
    if (typeof record['isDraft'] === 'boolean') {
      item.isDraft = record['isDraft'];
    }
    // Fail-closed (S-4): nur ein explizites `false` gilt als Repo-eigener PR.
    const branch = record['headRefName'];
    result.push({
      item,
      labels: [],
      headRefName: typeof branch === 'string' ? branch : null,
      isCrossRepository: record['isCrossRepository'] !== false,
    });
  }
  return result;
}

/** Validiert die Ausgabe von `gh issue list --json …`; ungültige Einträge werden verworfen. */
export function parseGhIssues(json: unknown, repo: string): WorkItem[] {
  return parseIssueEntries(json, repo).map((entry) => entry.item);
}

/** Validiert die Ausgabe von `gh pr list --json …`; ungültige Einträge werden verworfen. */
export function parseGhPullRequests(json: unknown, repo: string): WorkItem[] {
  return parsePullRequestEntries(json, repo).map((entry) => entry.item);
}

const FAILED_VALUES = new Set([
  'FAILURE',
  'CANCELLED',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
  'ERROR',
]);
const OK_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

function classifyCheck(check: unknown): Exclude<CheckState, 'none'> {
  if (!isRecord(check)) {
    return 'pending';
  }
  const { conclusion, state, status } = check;
  if (typeof conclusion === 'string' && FAILED_VALUES.has(conclusion)) {
    return 'failure';
  }
  if (typeof state === 'string' && FAILED_VALUES.has(state)) {
    return 'failure';
  }
  if (status === 'COMPLETED' && typeof conclusion === 'string' && OK_CONCLUSIONS.has(conclusion)) {
    return 'success';
  }
  if (status === undefined && state === 'SUCCESS') {
    return 'success';
  }
  return 'pending'; // läuft, wartet oder unbekannt: nie fälschlich "grün"
}

/** Fasst `statusCheckRollup` von `gh pr list` zu einer Ampel zusammen. */
export function summarizeChecks(rollup: unknown): CheckState {
  if (!Array.isArray(rollup) || rollup.length === 0) {
    return 'none';
  }
  const states = (rollup.slice(0, MAX_CHECKS) as unknown[]).map(classifyCheck);
  if (states.includes('failure')) {
    return 'failure';
  }
  return states.includes('pending') ? 'pending' : 'success';
}

/** Liefert die Issue-Nummer aus Branchnamen der Form `<typ>/<nr>-<kurzname>`, sonst `null`. */
export function issueNumberFromBranch(branch: string): number | null {
  if (typeof branch !== 'string' || branch.length > MAX_BRANCH_LENGTH) {
    return null;
  }
  const match = BRANCH.exec(branch);
  return match?.[1] === undefined ? null : Number(match[1]);
}
