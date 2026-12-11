import { checkPlainText, checkWorkflow } from './check.js';
import {
  checkMarkdown,
  collectLinkTargets,
  findWorkshopReferences,
  isAbsoluteTarget,
  resolveRelativeTarget,
} from './markdown.js';
import { mask, scanText } from './scan.js';
import { checkSubWorkflows } from './subworkflow-files.js';
import { checkPng } from './png.js';
import type { FileFinding } from './check-files.js';
import type { Finding, PortfolioManifest, WorkflowMeta } from './types.js';

/** Dateien eines Prototyps im Schaufenster (`workflows/<slug>/…`). */
export const PUBLISHED_WORKFLOW_FILES = ['workflow.json', 'README.md', 'screenshot.png'] as const;
/** Dateien auf oberster Ebene des Schaufensters. */
export const PUBLISHED_ROOT_FILES = ['README.md', 'LICENSE', 'CHANGELOG.md'] as const;

const SUB_NAME = '[a-z0-9]+(?:-[a-z0-9]+)*';
/** Dateien eines Prototyps, auch die seiner Unter-Workflows (ADR 0006); Gruppen: Slug, Datei, Name. */
const WORKFLOW_FILE = new RegExp(
  `^workflows/([^/]+)/(workflow\\.json|README\\.md|screenshot\\.png|sub-(${SUB_NAME})\\.json|screenshot-sub-(${SUB_NAME})\\.png)$`,
);
/** Verweis der Wurzel-README auf eine Datei eines Unter-Workflows (nicht erlaubt). */
const NAME_RUN = /[a-z0-9-]+/gi;
const FILE_SUFFIX = /^\.(?:json|png)/i;
const HEADING = /^(#{1,6})[ \t]+\S/;
const CREDENTIALS_TITLE = 'required credentials';
/** Größte Verschachtelung in `workflow.json` beim Durchsuchen der Texte. */
const MAX_JSON_DEPTH = 100;
const WORKFLOW_MENTION = /(?<![\w./-])workflows\/([A-Za-z0-9_-]+)/g;

export type ShowcaseFiles = ReadonlyMap<string, Uint8Array>;

function toText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}

function add(out: FileFinding[], file: string, findings: readonly Finding[]): void {
  out.push(...findings.map((item) => ({ ...item, file })));
}

function inconsistent(out: FileFinding[], file: string, value: string): void {
  out.push({ file, kind: 'inconsistent', path: '', excerpt: mask(value) });
}

/** Alle Texte und Schlüssel eines JSON-Werts mit ihrem Pfad (ohne Rekursion, Tiefe begrenzt). */
function jsonTexts(value: unknown): { path: string; text: string }[] | undefined {
  const out: { path: string; text: string }[] = [];
  const stack: { path: string; value: unknown; depth: number }[] = [{ path: '', value, depth: 0 }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (item.depth > MAX_JSON_DEPTH) {
      return undefined;
    }
    if (typeof item.value === 'string') {
      out.push({ path: item.path, text: item.value });
    } else if (item.value !== null && typeof item.value === 'object') {
      for (const [key, child] of Object.entries(item.value)) {
        const path = `${item.path}.${key}`;
        out.push({ path, text: key });
        stack.push({ path, value: child, depth: item.depth + 1 });
      }
    }
  }
  return out;
}

/**
 * `workflow.json`: nur in der kanonischen Form von `pull` (zwei Leerzeichen, abschließender
 * Zeilenumbruch). Doppelte Schlüssel würden beim Parsen verschwinden, der Rohtext aber veröffentlicht
 * werden; in kanonischer Form kann das nicht vorkommen. Trennungsprüfung auf Rohtext und auf allen
 * geparsten Texten und Schlüsseln (JSON-Escapes), alle weiteren Regeln auf den geparsten Strings.
 */
function checkWorkflowFile(
  name: string,
  text: string,
  meta: WorkflowMeta | undefined,
  out: FileFinding[],
  errors: string[],
): void {
  const rawFindings = [...findWorkshopReferences(text), ...workflowReferences(text)];
  add(out, name, rawFindings);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    errors.push(`${name}: is not valid JSON.`);
    return;
  }
  if (text !== `${JSON.stringify(parsed, null, 2)}\n`) {
    errors.push(`${name}: is not in canonical form (as written by pull).`);
    return;
  }
  const texts = jsonTexts(parsed);
  if (texts === undefined) {
    errors.push(`${name}: is nested too deeply.`);
    return;
  }
  const known = new Set(rawFindings.map((item) => item.excerpt));
  for (const item of texts) {
    const hidden = findWorkshopReferences(item.text).filter((found) => !known.has(found.excerpt));
    out.push(...hidden.map((found) => ({ ...found, file: name, path: item.path })));
  }
  if (meta !== undefined) {
    add(out, name, checkWorkflow(parsed, meta, name.slice(name.lastIndexOf('/') + 1)));
  }
}

/** Verweise auf interne n8n-Kennungen im Rohtext (U3), maskiert. */
function workflowReferences(text: string): Finding[] {
  return scanText(text)
    .filter((hit) => hit.kind === 'workflow-reference')
    .map((hit) => ({ kind: hit.kind, path: '', excerpt: mask(hit.value) }));
}

/** Ebene der Überschrift `Required credentials`, sonst `undefined` (Vergleich ohne Regex). */
function headingLevel(line: string): number | undefined {
  const trimmed = line.trim();
  const hashes = trimmed.length - trimmed.replace(/^#+/, '').length;
  if (hashes < 1 || hashes > 6) {
    return undefined;
  }
  let title = trimmed.slice(hashes);
  if (!/^[ \t]/.test(title)) {
    return undefined;
  }
  while (title.endsWith('#')) {
    title = title.slice(0, -1);
  }
  return title.trim().toLowerCase() === CREDENTIALS_TITLE ? hashes : undefined;
}

/** Abschnitt unter der Überschrift `Required credentials` (bis zur nächsten gleich hohen). */
function credentialsSection(text: string): string | undefined {
  const lines = text.split(/\r\n|\r|\n/);
  const startIndex = lines.findIndex((line) => headingLevel(line) !== undefined);
  if (startIndex < 0) {
    return undefined;
  }
  const level = headingLevel(lines[startIndex] ?? '') ?? 1;
  const rest = lines.slice(startIndex + 1);
  const end = rest.findIndex((line) => (HEADING.exec(line)?.[1] ?? '######1').length <= level);
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

/** Kommt `word` als ganzes Wort vor (Buchstaben, Ziffern, `-`, `_` davor/danach zählen nicht)? */
function containsWord(text: string, word: string): boolean {
  const isWordChar = (char: string | undefined): boolean => /[\w-]/.test(char ?? '');
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + word.length])) {
      return true;
    }
  }
  return false;
}

function checkPrototypeReadme(
  file: string,
  text: string,
  meta: WorkflowMeta,
  out: FileFinding[],
): void {
  // Haupt- und Unter-Workflows zusammen (ADR 0006)
  const credentials = [
    ...new Set([
      ...meta.requiredCredentials,
      ...(meta.subWorkflows ?? []).flatMap((sub) => sub.requiredCredentials),
    ]),
  ];
  if (credentials.length === 0) {
    return;
  }
  const section = credentialsSection(text);
  if (section === undefined) {
    inconsistent(out, file, 'Required credentials');
    return;
  }
  for (const credential of credentials) {
    if (!containsWord(section, credential)) {
      inconsistent(out, file, credential);
    }
  }
}

function checkRootReadme(text: string, manifest: PortfolioManifest, out: FileFinding[]): void {
  const file = 'README.md';
  const linked = new Set<string>();
  for (const target of collectLinkTargets(text, { visibleOnly: true })) {
    if (!isAbsoluteTarget(target.value)) {
      const resolved = resolveRelativeTarget(target.value, file);
      if (resolved !== undefined) {
        linked.add(resolved);
      }
    }
  }
  for (const slug of manifest.workflows) {
    for (const expected of [`workflows/${slug}`, `workflows/${slug}/screenshot.png`]) {
      if (!linked.has(expected)) {
        inconsistent(out, file, expected);
      }
    }
  }
  if (mentionsSubFile(text)) {
    inconsistent(out, file, 'sub-…');
  }
  const mentioned = new Set([...text.matchAll(WORKFLOW_MENTION)].map((match) => match[1] ?? ''));
  for (const slug of mentioned) {
    if (!manifest.workflows.includes(slug)) {
      inconsistent(out, file, slug);
    }
  }
}

/**
 * Nennt der Text eine Datei `…sub-<name>.json|png`? Linear: die Namensläufe sind disjunkt (kein
 * Backtracking über überlappende Quantoren), danach prüfen nur `indexOf` und ein verankerter Test.
 */
function mentionsSubFile(text: string): boolean {
  for (const run of text.matchAll(NAME_RUN)) {
    const at = run[0].toLowerCase().indexOf('sub-');
    const end = run.index + run[0].length;
    if (at >= 0 && at + 4 < run[0].length && FILE_SUFFIX.test(text.slice(end, end + 6))) {
      return true;
    }
  }
  return false;
}

/**
 * Prüft die Dateien des Schaufensters (Pfad im Schaufenster → Inhalt) mit allen Regeln aus
 * ADR 0005. Dieselbe Funktion prüft die Quelle (`check`) und die Ausgabe von `build`.
 * Strukturfehler (kein gültiges JSON) kommen in `errors`, alles andere als Befund.
 */
export function checkShowcaseFiles(
  files: ShowcaseFiles,
  manifest: PortfolioManifest | undefined,
  metas: ReadonlyMap<string, WorkflowMeta>,
  errors: string[],
): FileFinding[] {
  const out: FileFinding[] = [];
  const names = new Set(files.keys());
  for (const [name, bytes] of files) {
    const workflowMatch = WORKFLOW_FILE.exec(name);
    const slug = workflowMatch?.[1];
    const kind = workflowMatch?.[2];
    const meta = slug === undefined ? undefined : metas.get(slug);
    const subNames = new Set((meta?.subWorkflows ?? []).map((sub) => sub.name));
    const subJson = workflowMatch?.[3];
    const subImage = workflowMatch?.[4];
    if (name === 'LICENSE') {
      const text = toText(bytes);
      add(out, name, [...checkPlainText(text), ...findWorkshopReferences(text)]);
    } else if (kind === 'workflow.json' || (subJson !== undefined && subNames.has(subJson))) {
      checkWorkflowFile(name, toText(bytes), meta, out, errors);
    } else if (kind === 'screenshot.png' || (subImage !== undefined && subNames.has(subImage))) {
      add(out, name, checkPng(bytes, ''));
    } else if (name.endsWith('.md') && (kind === 'README.md' || isRootFile(name))) {
      const text = toText(bytes);
      add(
        out,
        name,
        checkMarkdown(text, { path: name, files: names, exceptions: meta?.allowedValues ?? [] }),
      );
      if (meta !== undefined && kind === 'README.md') {
        checkPrototypeReadme(name, text, meta, out);
      }
      if (name === 'README.md' && manifest !== undefined) {
        checkRootReadme(text, manifest, out);
      }
    } else if (!isRootFile(name)) {
      out.push({ file: name, kind: 'unexpected-file', path: '', excerpt: mask(name) });
    }
  }
  for (const [slug, meta] of metas) {
    checkSubWorkflowsOf(slug, meta, files, out);
  }
  return out;
}

function parseOrUndefined(bytes: Uint8Array | undefined): unknown {
  try {
    return bytes === undefined ? undefined : (JSON.parse(toText(bytes)) as unknown);
  } catch {
    return undefined; // Der Fehler "kein gültiges JSON" kommt schon aus `checkWorkflowFile`.
  }
}

/** Haupt- und Unter-Workflows eines Prototyps gegeneinander (Aufrufe, Auslöser, README). */
function checkSubWorkflowsOf(
  slug: string,
  meta: WorkflowMeta,
  files: ShowcaseFiles,
  out: FileFinding[],
): void {
  const folder = `workflows/${slug}`;
  const subs = new Map<string, unknown>();
  for (const sub of meta.subWorkflows ?? []) {
    const parsed = parseOrUndefined(files.get(`${folder}/sub-${sub.name}.json`));
    if (parsed !== undefined) {
      subs.set(sub.name, parsed);
    }
  }
  const readme = files.get(`${folder}/README.md`);
  checkSubWorkflows(
    folder,
    parseOrUndefined(files.get(`${folder}/workflow.json`)),
    subs,
    readme === undefined ? undefined : toText(readme),
    out,
  );
}

function isRootFile(name: string): boolean {
  return (PUBLISHED_ROOT_FILES as readonly string[]).includes(name);
}
