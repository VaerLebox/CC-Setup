import path from 'node:path';
import { COMPANION_KINDS, README_EXCEPTION_PATH, isValidException } from './check.js';
import { mask, scanText, type Hit } from './scan.js';
import type { AllowedValue, Finding, FindingKind } from './types.js';

/** Größtes erlaubtes Markdown-Dokument (N-D1): 100 KB. */
export const MAX_MARKDOWN_BYTES = 100 * 1024;
/** Mehr Befunde braucht niemand; schützt vor riesigen Ausgaben. */
const MAX_FINDINGS = 500;

/** Hosts, auf die Links zeigen dürfen (ADR 0005, Abschnitt 2). */
const LINK_HOSTS: ReadonlySet<string> = new Set(['n8n.io', 'docs.n8n.io']);
const BADGE_HOST = 'img.shields.io';
const BADGE_PREFIX = '/badge/';
/** Diese Pfade unter `/badge/` laden Daten von fremden Adressen (kein statisches Badge). */
const DYNAMIC_BADGE = /^\/badge\/(?:dynamic|endpoint)(?:\/|$)/i;

/** HTML-Allowlist aus ADR 0005, Abschnitt 2. */
const ALLOWED_TAGS: ReadonlySet<string> = new Set([
  'img',
  'p',
  'br',
  'a',
  'picture',
  'source',
  'sub',
  'sup',
  'details',
  'summary',
]);
const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'src',
  'srcset',
  'href',
  'alt',
  'width',
  'height',
  'align',
  'media',
]);

/** Die Schlüsselwörter, die auf die Werkstatt oder Marcs Konto zeigen (N-I14). */
const WORKSHOP_TERMS = /vaerlebox|cc[-_ ]?setup|github\.com|(?<![\w&])#\d{1,5}(?!\w)/gi;

const MAX_TARGET_LENGTH = 2000;
const MAX_LABEL_LENGTH = 500;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const COMMENT_START = '<!--';
const COMMENT_END = '-->';

export interface MarkdownContext {
  /** Pfad der Datei im Schaufenster, z. B. `workflows/demo/README.md` */
  path: string;
  /** Alle Dateien des Schaufensters (Pfade mit `/`) */
  files: ReadonlySet<string>;
  /** Ausnahmen aus `meta.json`; nur Pfade der Form `README.md:<zeile>` zählen */
  exceptions?: readonly AllowedValue[];
}

/** Ein Link- oder Bild-Ziel mit Position im Text. */
export interface LinkTarget {
  value: string;
  image: boolean;
  /** Zeile (ab 1) */
  line: number;
}

function finding(kind: FindingKind, line: number, value: string): Finding {
  return { kind, path: `line ${String(line)}`, excerpt: mask(value) };
}

/** Rechnet Textpositionen in Zeilennummern um (Binärsuche über die Zeilenanfänge). */
class LineIndex {
  private readonly starts: number[] = [0];

  constructor(text: string) {
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
      this.starts.push(i + 1);
    }
  }

  lineOf(index: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if ((this.starts[mid] ?? 0) <= index) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return low + 1;
  }
}

const ENTITY_CHARS: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  commat: '@',
  period: '.',
  sol: '/',
  colon: ':',
  lowbar: '_',
  hyphen: '-',
  dash: '-',
};

/**
 * Macht Markdown-Escapes und HTML-Entities rückgängig. Beides stellt GitHub als normalen Text
 * dar (`jane\@corp.com`, `jane&#64;corp.com`), die Textprüfung muss es daher auch sehen.
 */
function unescapeText(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d{1,7});/g, (_, dec: string) => codePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]{2,8});/gi, (all, name: string) => ENTITY_CHARS[name.toLowerCase()] ?? all)
    .replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

function codePoint(value: number): string {
  return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
}

function distinctHits(hits: readonly Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter((hit) => {
    const key = `${hit.kind}\u0000${hit.value}`;
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}

/** Alle Treffer einer Zeile: Rohtext und entschärfte Fassung (Escapes/Entities aufgelöst). */
function lineHits(line: string): Hit[] {
  const plain = unescapeText(line);
  return distinctHits([...scanText(line), ...(plain === line ? [] : scanText(plain))]);
}

/** Ausnahmen der README, nach Zeilennummer. Ungültige Einträge werden hier als Befund gemeldet. */
function readmeExceptions(
  exceptions: readonly AllowedValue[],
  lines: readonly string[],
  out: Finding[],
): Set<number> {
  const accepted = new Set<number>();
  exceptions.forEach((entry, index) => {
    const lineNumber = Number(README_EXCEPTION_PATH.exec(entry.path)?.[1]);
    if (Number.isNaN(lineNumber)) {
      return; // Pfade zu workflow.json prüft `checkWorkflow`.
    }
    const text = lines[lineNumber - 1];
    if (text === undefined || text !== entry.value || !isValidException(text, lineHits(text))) {
      out.push({
        kind: 'invalid-exception',
        path: `allowedValues[${String(index)}]`,
        excerpt: mask(entry.value),
      });
      return;
    }
    accepted.add(lineNumber);
  });
  return accepted;
}

/** Textregeln (Geheimnisse, Entropie, E-Mail, lokale Pfade, private URLs, IPs) auf dem Rohtext. */
function checkTextRules(
  lines: readonly string[],
  accepted: ReadonlySet<number>,
  out: Finding[],
): void {
  lines.forEach((line, index) => {
    if (accepted.has(index + 1)) {
      return;
    }
    for (const hit of lineHits(line)) {
      if (COMPANION_KINDS.has(hit.kind)) {
        out.push(finding(hit.kind, index + 1, hit.value));
      }
    }
  });
}

/** Trennungsprüfung (N-I14): Verweise auf die Werkstatt oder Marcs Konto, nie freigebbar. */
export function findWorkshopReferences(text: string): Finding[] {
  const out: Finding[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    const plain = unescapeText(line);
    const variants = plain === line ? [line] : [line, plain];
    const seen = new Set<string>();
    for (const variant of variants) {
      for (const match of variant.matchAll(WORKSHOP_TERMS)) {
        if (!seen.has(match[0])) {
          seen.add(match[0]);
          out.push(finding('workshop-reference', index + 1, match[0]));
        }
      }
    }
  });
  return out.slice(0, MAX_FINDINGS);
}

/* ---------- Ziele von Links und Bildern ---------- */

interface Found {
  value: string;
  image: boolean;
  /** Referenz-Definition: ob Link oder Bild, steht erst an der Verwendung; beide Regeln gelten */
  definition?: boolean;
  start: number;
  end: number;
}

interface Scan {
  targets: Found[];
  htmlProblems: { index: number; value: string }[];
}

/** Zeichen, die einen unquotierten Attributwert oder Tag-Namen beenden. */
function isSpace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';
}

/**
 * Liest ein Tag ab `start` (zeigt auf `<`). Linear, ohne Backtracking. Gibt das Ende (Index nach
 * `>`) zurück oder `undefined`, wenn es kein Tag ist. Meldet Tags/Attribute außerhalb der
 * Allowlist und sammelt `href`/`src`/`srcset`.
 */
function readTag(
  text: string,
  start: number,
  scan: Scan,
  closing: Map<string, boolean>,
): number | undefined {
  let i = start + 1;
  const isEndTag = text[i] === '/';
  if (isEndTag) {
    i++;
  }
  const nameStart = i;
  while (/[A-Za-z0-9-]/.test(text[i] ?? '')) {
    i++;
  }
  const name = text.slice(nameStart, i).toLowerCase();
  const next = text[i];
  if (
    name === '' ||
    !/[A-Za-z]/.test(name[0] ?? '') ||
    !(next === '>' || next === '/' || isSpace(next))
  ) {
    return undefined; // z. B. `<https://…>` (Autolink) oder `a < b`
  }
  const problems: string[] = [];
  if (!ALLOWED_TAGS.has(name)) {
    problems.push(`<${name}>`);
  }
  while (i < text.length && text[i] !== '>') {
    if (isSpace(text[i]) || text[i] === '/') {
      i++;
      continue;
    }
    const attrStart = i;
    while (i < text.length && !/[\s=>/"'<]/.test(text[i] ?? '')) {
      i++;
    }
    if (i === attrStart) {
      problems.push('malformed tag');
      scan.htmlProblems.push({ index: start, value: problems.join(' ') });
      return start + 1;
    }
    const attr = text.slice(attrStart, i).toLowerCase();
    if (!ALLOWED_ATTRIBUTES.has(attr)) {
      problems.push(attr);
    }
    while (isSpace(text[i])) {
      i++;
    }
    if (text[i] !== '=') {
      continue;
    }
    i++;
    while (isSpace(text[i])) {
      i++;
    }
    const quote = text[i] === '"' || text[i] === "'" ? text[i] : undefined;
    let valueStart = i;
    let valueEnd: number;
    if (quote === undefined) {
      while (i < text.length && !isSpace(text[i]) && text[i] !== '>') {
        i++;
      }
      valueEnd = i;
    } else {
      valueStart = i + 1;
      valueEnd = closing.get(quote) === false ? -1 : text.indexOf(quote, valueStart);
      if (valueEnd < 0) {
        closing.set(quote, false); // kein weiteres Suchen bis zum Textende (bleibt linear)
        problems.push('unterminated attribute');
        scan.htmlProblems.push({ index: start, value: problems.join(' ') });
        return start + 1;
      }
      i = valueEnd + 1;
    }
    collectAttributeTargets(attr, text.slice(valueStart, valueEnd), valueStart, scan);
  }
  if (i >= text.length) {
    problems.push('unterminated tag');
  }
  if (problems.length > 0) {
    scan.htmlProblems.push({ index: start, value: problems.join(' ') });
  }
  return i + 1;
}

function collectAttributeTargets(attr: string, value: string, start: number, scan: Scan): void {
  if (attr === 'href') {
    scan.targets.push({ value: value.trim(), image: false, start, end: start + value.length });
  } else if (attr === 'src') {
    scan.targets.push({ value: value.trim(), image: true, start, end: start + value.length });
  } else if (attr === 'srcset') {
    // Jeder Eintrag ist ein Ziel (optional gefolgt von Breite/Dichte).
    let offset = 0;
    for (const candidate of value.split(',')) {
      const trimmed = candidate.trim();
      const url = trimmed.split(/\s+/, 1)[0] ?? '';
      scan.targets.push({
        value: url,
        image: true,
        start: start + offset,
        end: start + offset + candidate.length,
      });
      offset += candidate.length + 1;
    }
  }
}

/** Sucht HTML-Tags und -Kommentare; Kommentare sind erlaubt, ihr Text wird aber geprüft. */
function scanHtml(text: string, scan: Scan): void {
  const closing = new Map<string, boolean>();
  for (let i = text.indexOf('<'); i >= 0 && i < text.length; i = text.indexOf('<', i)) {
    if (text.startsWith(COMMENT_START, i)) {
      const end = text.indexOf(COMMENT_END, i + COMMENT_START.length);
      if (end < 0) {
        scan.htmlProblems.push({ index: i, value: 'unterminated comment' });
        return;
      }
      i = end + COMMENT_END.length;
      continue;
    }
    const after = text[i + 1];
    if (after === '!' || after === '?') {
      scan.htmlProblems.push({ index: i, value: text.slice(i, i + 12) });
      i += 2;
      continue;
    }
    const end = readTag(text, i, scan, closing);
    i = end ?? i + 1;
  }
}

/** Sucht zum `](` an Position `at` das passende `[` (für die Unterscheidung Link/Bild). */
function isImageAt(text: string, at: number): boolean {
  let depth = 0;
  const limit = Math.max(0, at - MAX_LABEL_LENGTH);
  for (let i = at - 1; i >= limit; i--) {
    const char = text[i];
    if (char === '\n') {
      return false;
    }
    if (char === ']') {
      depth++;
    } else if (char === '[') {
      if (depth === 0) {
        return text[i - 1] === '!';
      }
      depth--;
    }
  }
  return false;
}

/** Inline-Links und -Bilder: `[text](ziel "titel")`. */
function scanInline(text: string, scan: Scan): void {
  for (let i = text.indexOf(']('); i >= 0; i = text.indexOf('](', i + 2)) {
    const from = i + 2;
    const close = text.indexOf(')', from);
    const newline = text.indexOf('\n', from);
    if (close < 0 || (newline >= 0 && newline < close) || close - from > MAX_TARGET_LENGTH) {
      continue;
    }
    const inner = text.slice(from, close).trim();
    const value = inner.startsWith('<')
      ? inner.slice(1, Math.max(inner.indexOf('>'), 1))
      : (inner.split(/\s+/, 1)[0] ?? '');
    scan.targets.push({ value, image: isImageAt(text, i), start: from, end: close });
  }
}

const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]{0,2000})>/g;
const REFERENCE_DEFINITION =
  /^ {0,3}\[(?!\^)[^\]\n]{1,200}\]:[ \t]*(<[^>\n]{0,2000}>|\S{1,2000})/gm;
const BARE_URL = /(?:\b[a-z][a-z0-9+.-]{1,31}:\/\/|\bwww\.)[^\s<>"'`]{0,2000}/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]*_~]+$/;

function scanAutolinks(text: string, scan: Scan): void {
  for (const match of text.matchAll(AUTOLINK)) {
    scan.targets.push({
      value: match[1] ?? '',
      image: false,
      start: match.index + 1,
      end: match.index + match[0].length - 1,
    });
  }
}

function scanDefinitions(text: string, scan: Scan): void {
  for (const match of text.matchAll(REFERENCE_DEFINITION)) {
    const raw = match[1] ?? '';
    const value = raw.startsWith('<') ? raw.slice(1, -1) : raw;
    const end = match.index + match[0].length;
    scan.targets.push({ value, image: false, definition: true, start: end - raw.length, end });
  }
}

/** Nackte Adressen, die nicht schon als Ziel einer anderen Schreibweise erfasst sind. */
function scanBareUrls(text: string, scan: Scan): void {
  const covered = new Uint8Array(text.length);
  for (const target of scan.targets) {
    covered.fill(1, target.start, Math.min(target.end, text.length));
  }
  for (const match of text.matchAll(BARE_URL)) {
    if (covered[match.index] === 1) {
      continue;
    }
    const value = match[0].replace(TRAILING_PUNCTUATION, '');
    scan.targets.push({
      value,
      image: false,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
}

function scanTargets(text: string): Scan {
  const scan: Scan = { targets: [], htmlProblems: [] };
  scanHtml(text, scan);
  scanInline(text, scan);
  scanAutolinks(text, scan);
  scanDefinitions(text, scan);
  scanBareUrls(text, scan);
  return scan;
}

/** Alle Link- und Bild-Ziele eines Markdown-Textes (alle Schreibweisen). */
export function collectLinkTargets(text: string): LinkTarget[] {
  const lines = new LineIndex(text);
  return scanTargets(text).targets.map((target) => ({
    value: target.value,
    image: target.image,
    line: lines.lineOf(target.start),
  }));
}

/** Ist das Ziel eine Adresse mit Schema oder ohne Schema, aber mit Host (`//host`)? */
export function isAbsoluteTarget(value: string): boolean {
  return SCHEME.test(value) || value.startsWith('//');
}

/**
 * Löst ein relatives Ziel gegen die Datei `from` auf (ohne Anker/Abfrage, ohne Prüfung auf
 * Existenz). `undefined` bei Ausbruch nach oben, `.github/`, Backslash oder Steuerzeichen.
 */
export function resolveRelativeTarget(value: string, from: string): string | undefined {
  const withoutSuffix = value.split(/[#?]/, 1)[0] ?? '';
  let decoded: string;
  try {
    decoded = decodeURIComponent(withoutSuffix);
  } catch {
    return undefined;
  }
  // eslint-disable-next-line no-control-regex -- Steuerzeichen in Zielen sollen gezielt abgelehnt werden
  if (decoded === '' || decoded.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(decoded)) {
    return undefined;
  }
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded));
  const trimmed = resolved.replace(/\/+$/, '');
  if (trimmed === '..' || trimmed.startsWith('../')) {
    return undefined;
  }
  if (trimmed.split('/').some((segment) => segment.toLowerCase() === '.github')) {
    return undefined;
  }
  return trimmed === '' ? '.' : trimmed;
}

function isAllowedAbsolute(value: string, image: boolean): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') {
    return false;
  }
  if (image) {
    return (
      url.hostname === BADGE_HOST &&
      url.pathname.startsWith(BADGE_PREFIX) &&
      !DYNAMIC_BADGE.test(url.pathname) &&
      !url.searchParams.has('url')
    );
  }
  return LINK_HOSTS.has(url.hostname);
}

function targetExists(resolved: string, files: ReadonlySet<string>): boolean {
  if (resolved === '.' || files.has(resolved)) {
    return true;
  }
  const prefix = `${resolved}/`;
  return [...files].some((file) => file.startsWith(prefix));
}

function isAllowedTarget(value: string, image: boolean, ctx: MarkdownContext): boolean {
  if (value.startsWith('#') && value.length > 1) {
    return !image; // Sprung innerhalb der Seite
  }
  if (isAbsoluteTarget(value)) {
    return !value.startsWith('//') && isAllowedAbsolute(value, image);
  }
  const resolved = resolveRelativeTarget(value, ctx.path);
  return resolved !== undefined && targetExists(resolved, ctx.files);
}

/**
 * Prüft ein Markdown-Dokument (ADR 0005, Abschnitt 2): Größe, Textregeln auf dem Rohtext
 * (auch Code-Blöcke und HTML-Kommentare), Link- und Bild-Ziele, HTML-Allowlist und
 * Trennungsprüfung. Reine Funktion; Befunde enthalten nur maskierte Auszüge.
 */
export function checkMarkdown(text: string, ctx: MarkdownContext): Finding[] {
  if (Buffer.byteLength(text) > MAX_MARKDOWN_BYTES) {
    return [{ kind: 'too-large', path: '', excerpt: 'file' }];
  }
  const out: Finding[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  const accepted = readmeExceptions(ctx.exceptions ?? [], lines, out);
  checkTextRules(lines, accepted, out);
  out.push(...findWorkshopReferences(text));
  const index = new LineIndex(text);
  const scan = scanTargets(text);
  for (const target of scan.targets) {
    const allowed =
      isAllowedTarget(target.value, target.image, ctx) ||
      (target.definition === true && isAllowedTarget(target.value, true, ctx));
    if (!allowed) {
      out.push(finding('markdown-link', index.lineOf(target.start), target.value));
    }
  }
  for (const problem of scan.htmlProblems) {
    out.push(finding('markdown-html', index.lineOf(problem.index), problem.value));
  }
  return out.slice(0, MAX_FINDINGS);
}
