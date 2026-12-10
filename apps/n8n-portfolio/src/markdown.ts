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

/**
 * Die Schlüsselwörter, die auf die Werkstatt oder Marcs Konto zeigen (N-I14). Der Name der
 * Werkstatt-Organisation fehlt noch, weil er nicht feststeht: siehe Issue #33.
 */
const WORKSHOP_TERMS =
  /vaerlebox|(?<!hypo|syn|paren|anti|pros|epen)thesis|bachelorarbeit|masterarbeit|abschlussarbeit|cc[-_ ]?setup|github\.com|(?<![\w&])#\d{1,5}(?!\w)/gi;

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
  ndash: '-',
  mdash: '-',
  minus: '-',
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '',
  zwj: '',
  zwnj: '',
  lrm: '',
  rlm: '',
  NewLine: '',
  Tab: '',
};

/**
 * Macht Markdown-Escapes und HTML-Entities rückgängig. Beides stellt GitHub als normalen Text
 * dar (`jane\@corp.com`, `jane&#64;corp.com`), die Textprüfung muss es daher auch sehen.
 */
function unescapeText(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d{1,7});/g, (_, dec: string) => codePoint(Number.parseInt(dec, 10)))
    .replace(
      /&([a-z][a-z0-9]{1,31});/gi,
      (all, name: string) => ENTITY_CHARS[name] ?? ENTITY_CHARS[name.toLowerCase()] ?? all,
    )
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
  hiddenEmails(lines.join('\n'), accepted, out);
}

/** Unsichtbare Zeichen (Unicode-Klasse Cf, dazu U+034F und U+180E), die in der Darstellung nicht auffallen. */
function isInvisible(char: string): boolean {
  return INVISIBLE.test(char);
}
/** Zeichen, die GitHub beim Darstellen verschluckt oder die Wörter nur optisch trennen. */
const EMPHASIS = new Set(['*', '_', '~', '`']);
const ENTITY_AT = /&(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/iy;
const NAMED_ENTITY = /&([a-z][a-z0-9]{1,31});/gi;
const INVISIBLE = /^[\p{Cf}\u034F\u180E]$/u;
const INVISIBLE_ALL = /[\p{Cf}\u034F\u180E]/gu;
const DASHES = /[\u2010-\u2015\u2212]/g;

/** Vereinheitlicht Schreibweisen: Kompatibilitätsformen (NFKC), alle Strichvarianten zu `-`. */
function foldText(text: string): string {
  return text.normalize('NFKC').replace(DASHES, '-');
}

interface Normalized {
  text: string;
  /** Zeile (ab 1) im Originaltext für jedes Zeichen von `text` */
  lines: number[];
}

/** Kurze Kommentare: `<!-->` und `<!--->` enden nach HTML-Regeln sofort. */
const SHORT_COMMENTS = ['<!-->', '<!--->'] as const;

/** Ende des Kommentars ab `i` (zeigt auf `<!--`); `text.length` wenn nicht beendet. */
function commentEnd(text: string, i: number): number {
  const short = SHORT_COMMENTS.find((start) => text.startsWith(start, i));
  if (short !== undefined) {
    return i + short.length;
  }
  const end = text.indexOf(COMMENT_END, i + COMMENT_START.length);
  return end < 0 ? text.length : end + COMMENT_END.length;
}

/** Ende eines Kommentars oder Tags ab `i`; `undefined`, wenn dort keines beginnt. */
function markupEnd(text: string, i: number, lastTagEnd: number): number | undefined {
  if (text[i] !== '<') {
    return undefined;
  }
  if (text.startsWith(COMMENT_START, i)) {
    return commentEnd(text, i);
  }
  if (i > lastTagEnd || !/[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
    return undefined;
  }
  return text.indexOf('>', i) + 1;
}

/**
 * Bildet ab, was ein Leser sieht: Kommentare und Tags, Entities, Escapes, unsichtbare Zeichen und
 * Hervorhebungen verschwinden. Ein Durchlauf; merkt sich die Originalzeile je Zeichen.
 */
function normalizeVisible(text: string): Normalized {
  const chars: string[] = [];
  const lines: number[] = [];
  const lastTagEnd = text.lastIndexOf('>');
  let line = 1;
  const push = (value: string): void => {
    for (const char of foldText(value)) {
      if (!isInvisible(char) && !EMPHASIS.has(char)) {
        chars.push(char);
        lines.push(line);
      }
    }
  };
  let i = 0;
  while (i < text.length) {
    const char = text[i] ?? '';
    const end = markupEnd(text, i, lastTagEnd);
    if (end !== undefined) {
      line += text.slice(i, end).split('\n').length - 1;
      i = end;
      continue;
    }
    if (char === '&') {
      ENTITY_AT.lastIndex = i;
      const entity = ENTITY_AT.exec(text)?.[0];
      if (entity !== undefined) {
        push(unescapeText(entity));
        i += entity.length;
        continue;
      }
    }
    if (char === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? '')) {
      i++;
      continue;
    }
    push(char);
    line += char === '\n' ? 1 : 0;
    i++;
  }
  return { text: chars.join(''), lines };
}

/** Benannte Entities ohne bekannte Auflösung: unklar, was sie darstellen, daher ein Befund. */
function unknownEntities(line: string): string[] {
  return [...line.matchAll(NAMED_ENTITY)]
    .map((match) => match[0])
    .filter((entity) => {
      const name = entity.slice(1, -1);
      return ENTITY_CHARS[name] === undefined && ENTITY_CHARS[name.toLowerCase()] === undefined;
    });
}

/** Trennungsprüfung (N-I14): Verweise auf die Werkstatt oder Marcs Konto, nie freigebbar. */
export function findWorkshopReferences(text: string): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const report = (line: number, term: string): void => {
    const key = `${String(line)}\u0000${term}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(finding('workshop-reference', line, term));
    }
  };
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    const plain = unescapeText(line);
    const variants = [line, plain, foldText(plain).replace(INVISIBLE_ALL, '')];
    for (const variant of new Set(variants)) {
      for (const match of variant.matchAll(WORKSHOP_TERMS)) {
        report(index + 1, match[0]);
      }
    }
    for (const entity of unknownEntities(line)) {
      report(index + 1, entity);
    }
  });
  const visible = normalizeVisible(text);
  const reported = new Set(out.map((item) => item.path));
  for (const match of visible.text.matchAll(WORKSHOP_TERMS)) {
    const line = visible.lines[match.index] ?? 1;
    if (!reported.has(`line ${String(line)}`)) {
      report(line, match[0]);
    }
  }
  return out.slice(0, MAX_FINDINGS);
}

/** E-Mail-Adressen, die erst nach dem Entfernen von Tags, Entities und Hervorhebung sichtbar werden. */
function hiddenEmails(text: string, accepted: ReadonlySet<number>, out: Finding[]): void {
  const visible = normalizeVisible(text);
  const known = new Set(out.map((item) => `${item.kind}\u0000${item.path}\u0000${item.excerpt}`));
  let offset = 0;
  for (const segment of visible.text.split('\n')) {
    const line = visible.lines[offset] ?? 1;
    offset += segment.length + 1;
    if (accepted.has(line)) {
      continue;
    }
    for (const hit of scanText(segment)) {
      const found = finding(hit.kind, line, hit.value);
      const key = `${found.kind}\u0000${found.path}\u0000${found.excerpt}`;
      if (hit.kind === 'email' && !known.has(key)) {
        known.add(key);
        out.push(found);
      }
    }
  }
}

/* ---------- Ziele von Links und Bildern ---------- */

interface Found {
  value: string;
  image: boolean;
  /** Referenz-Definition: ob Link oder Bild, steht erst an der Verwendung; beide Regeln gelten */
  definition?: boolean;
  /** Bezeichnung der Referenz-Definition (normalisiert), `undefined` wenn nicht ermittelbar */
  label?: string | undefined;
  /** Nicht sicher lesbares Ziel (Zeilenumbruch, zu lang, nicht geschlossen): immer ein Befund */
  invalid?: boolean;
  start: number;
  end: number;
}

interface Scan {
  targets: Found[];
  /** Bereiche `[von, bis)` der HTML-Kommentare */
  comments: [number, number][];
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
      const end = commentEnd(text, i);
      if (SHORT_COMMENTS.some((start) => text.startsWith(start, i))) {
        scan.htmlProblems.push({ index: i, value: 'short comment' });
      } else if (!text.slice(i, end).endsWith(COMMENT_END)) {
        scan.htmlProblems.push({ index: i, value: 'unterminated comment' });
        return;
      }
      scan.comments.push([i, end]);
      i = end;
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

/**
 * Gehört das `](` an Position `at` zu einem Bild (`![`)? Findet sich kein passendes `[`, gilt es als
 * Bild: die Bild-Regel ist strenger (fail closed).
 */
function isImageAt(text: string, at: number): boolean {
  let depth = 0;
  const limit = Math.max(0, at - MAX_LABEL_LENGTH);
  for (let i = at - 1; i >= limit; i--) {
    const char = text[i];
    if (char === ']') {
      depth++;
    } else if (char === '[') {
      if (depth === 0) {
        return text[i - 1] === '!';
      }
      depth--;
    }
  }
  return true;
}

/** Inline-Links und -Bilder: `[text](ziel "titel")`. Unlesbare Ziele sind ein Befund. */
function scanInline(text: string, scan: Scan): void {
  for (let i = text.indexOf(']('); i >= 0; i = text.indexOf('](', i + 2)) {
    const from = i + 2;
    const window = text.slice(from, from + MAX_TARGET_LENGTH + 1);
    const close = window.indexOf(')');
    const newline = window.indexOf('\n');
    if (close < 0 || (newline >= 0 && newline < close)) {
      const value = window.slice(0, 40).replace(/\s+/g, ' ');
      scan.targets.push({ value, image: true, invalid: true, start: from, end: from });
      continue;
    }
    const parsed = parseInlineTarget(window.slice(0, close));
    scan.targets.push({
      value: parsed.value,
      image: isImageAt(text, i),
      invalid: !parsed.valid,
      start: from,
      end: from + close,
    });
  }
}

const TITLE = /^(?:"[^"]*"|'[^']*'|\([^()]*\))$/;

/**
 * Zerlegt den Inhalt von `( … )` in Ziel und Rest. Hinter dem Ziel darf nur ein Titel stehen
 * (durch Leerraum getrennt, in "…", '…' oder (…)); alles andere macht GitHub womöglich zu einem
 * weiteren Link und gilt daher als ungültig.
 */
function parseInlineTarget(content: string): { value: string; valid: boolean } {
  const inner = content.trim();
  let value: string;
  let rest: string;
  if (inner.startsWith('<')) {
    const end = inner.indexOf('>');
    value = inner.slice(1, Math.max(end, 1));
    rest = end < 0 ? inner : inner.slice(end + 1);
    if (rest !== '' && !/^\s/.test(rest)) {
      return { value, valid: false };
    }
  } else {
    value = /^\S*/.exec(inner)?.[0] ?? '';
    rest = inner.slice(value.length);
  }
  rest = rest.trim();
  return { value, valid: rest === '' || TITLE.test(rest) };
}

const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]{0,2000})>/g;
const BARE_URL =
  /(?:[a-z][a-z0-9+.-]{1,31}:\/\/|www\.|(?<![\w:/.])\/\/(?=[\w[]))[^\s<>"'`]{0,2000}/gi;
const TRAILING_PUNCTUATION = '.,;:!?)]*_~';

/** Schneidet die Zeichen aus `chars` vom Ende ab (Schleife statt Regex: kein Backtracking). */
function stripEnd(value: string, chars: string): string {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1] ?? '')) {
    end--;
  }
  return value.slice(0, end);
}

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

/**
 * Label nach CommonMark (Leerraum zusammengefasst, Groß-/Kleinschreibung gefaltet, `ß` = `ss`).
 * Escapes und Entities in Labels sind mehrdeutig: dann `undefined` (der Aufrufer prüft streng).
 */
function normalizeLabel(label: string): string | undefined {
  if (/[\\&[\]]/.test(label)) {
    return undefined;
  }
  return label.trim().replace(/\s+/g, ' ').toUpperCase().toLowerCase();
}

/**
 * Referenz-Definitionen `[label]: ziel`. Bewusst grob und streng: jedes `]:` gilt, das Ziel darf in
 * der nächsten Zeile oder hinter `>` (Zitat) stehen, das Label beliebig lang sein.
 */
function scanDefinitions(text: string, scan: Scan): void {
  for (let i = text.indexOf(']:'); i >= 0; i = text.indexOf(']:', i + 2)) {
    let from = i + 2;
    const gapEnd = Math.min(text.length, from + MAX_TARGET_LENGTH);
    while (from < gapEnd && (isSpace(text[from]) || text[from] === '>')) {
      from++;
    }
    const window = text.slice(from, from + MAX_TARGET_LENGTH + 2);
    const bracketed = window.startsWith('<');
    const end = bracketed ? window.indexOf('>') : window.search(/[\s<>]|$/);
    const value = bracketed ? window.slice(1, Math.max(end, 1)) : window.slice(0, end);
    if (value === '') {
      continue;
    }
    const before = text.slice(Math.max(0, i - MAX_LABEL_LENGTH - 100), i);
    const open = before.lastIndexOf('[');
    if (before[open + 1] === '^') {
      continue; // Fußnote
    }
    const label =
      open < 0 || before[open - 1] === '\\' ? undefined : normalizeLabel(before.slice(open + 1));
    scan.targets.push({
      value,
      image: false,
      definition: true,
      label,
      invalid: end < 0 || value.length > MAX_TARGET_LENGTH,
      start: from,
      end: from + Math.max(end, value.length),
    });
  }
}

interface ReferenceUses {
  image: Set<string>;
  link: Set<string>;
  /** Es gibt Verwendungen mit mehrdeutigem Label: keine Definition ist sicher zuzuordnen. */
  ambiguous: boolean;
}

/** Ordnet jedem `[` das passende `]` zu (ein Durchlauf mit Stapel, linear). */
function matchBrackets(text: string): Map<number, number> {
  const closeOf = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') {
      open.push(i);
    } else if (text[i] === ']') {
      const start = open.pop();
      if (start !== undefined) {
        closeOf.set(start, i);
      }
    }
  }
  return closeOf;
}

/** Findet die Verwendungen `[text][label]`, `[label][]`, `[label]` und `![…]` von Referenzen. */
function collectReferenceUses(text: string): ReferenceUses {
  const uses: ReferenceUses = { image: new Set(), link: new Set(), ambiguous: false };
  const closeOf = matchBrackets(text);
  let skipUntil = 0; // das zweite `[…]` einer Referenz ist keine eigene Verwendung
  for (let i = text.indexOf('['); i >= 0; i = text.indexOf('[', i + 1)) {
    const close = closeOf.get(i) ?? -1;
    if (i < skipUntil) {
      continue;
    }
    if (close < 0 || close - i > MAX_LABEL_LENGTH || text[i - 1] === '\\') {
      uses.ambiguous = true; // unpaired, too long or escaped bracket: label cannot be determined
      continue;
    }
    if (text[close + 1] === '(' || text[close + 1] === ':') {
      continue;
    }
    let label = text.slice(i + 1, close);
    if (text[close + 1] === '[') {
      const end = text.indexOf(']', close + 2);
      const name = end < 0 || end - close > MAX_LABEL_LENGTH ? '' : text.slice(close + 2, end);
      label = name === '' ? label : name;
      skipUntil = end < 0 ? skipUntil : end;
    }
    const normalized = normalizeLabel(label);
    if (normalized === undefined) {
      uses.ambiguous = true;
    } else {
      (text[i - 1] === '!' ? uses.image : uses.link).add(normalized);
    }
  }
  return uses;
}

/** Nackte Adressen, die nicht schon als Ziel einer anderen Schreibweise erfasst sind. */
function scanBareUrls(text: string, scan: Scan): void {
  // Bereits erfasste Ziele werden durch Leerzeichen ersetzt (Positionen bleiben), damit ein
  // Treffer nicht über sie hinweg weiterläuft und eine fremde Adresse dahinter verdeckt.
  const chars = text.split('');
  for (const target of scan.targets) {
    for (let k = target.start; k < Math.min(target.end, chars.length); k++) {
      chars[k] = chars[k] === '\n' ? '\n' : ' ';
    }
  }
  for (const match of chars.join('').matchAll(BARE_URL)) {
    const value = stripEnd(match[0], TRAILING_PUNCTUATION);
    scan.targets.push({
      value,
      image: false,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
}

function scanTargets(text: string): Scan {
  const scan: Scan = { targets: [], comments: [], htmlProblems: [] };
  scanHtml(text, scan);
  scanInline(text, scan);
  scanAutolinks(text, scan);
  scanDefinitions(text, scan);
  scanBareUrls(text, scan);
  return scan;
}

/**
 * Alle Link- und Bild-Ziele eines Markdown-Textes (alle Schreibweisen). Mit `visibleOnly` zählen
 * Ziele in HTML-Kommentaren nicht (sie erscheinen nicht auf der Seite).
 */
export function collectLinkTargets(
  text: string,
  options: { visibleOnly?: boolean } = {},
): LinkTarget[] {
  const lines = new LineIndex(text);
  const scan = scanTargets(text);
  const visible = (target: Found): boolean =>
    options.visibleOnly !== true ||
    !scan.comments.some(([from, to]) => target.start >= from && target.start < to);
  return scan.targets.filter(visible).map((target) => ({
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
  const trimmed = stripEnd(resolved, '/');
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
  if (/&(?:#\w+|[a-z]\w*);/i.test(value)) {
    return false; // Entities im Ziel (`https&colon;//…`): nicht entschlüsseln, ablehnen
  }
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
 * Links und Bilder prüfen verschieden. Bei einer Referenz-Definition zählt die Verwendung: wer
 * als Bild benutzt wird, muss die Bild-Regel erfüllen, wer als Link benutzt wird, die Link-Regel.
 * Ohne erkennbare Verwendung genügt eine der beiden; ohne erkennbares Label müssen beide passen.
 */
function isTargetAllowed(target: Found, uses: ReferenceUses, ctx: MarkdownContext): boolean {
  if (target.invalid === true) {
    return false;
  }
  if (target.definition !== true) {
    return isAllowedTarget(target.value, target.image, ctx);
  }
  const unknown = target.label === undefined || uses.ambiguous;
  const asImage = unknown || uses.image.has(target.label ?? '');
  const asLink = unknown || uses.link.has(target.label ?? '');
  const imageOk = isAllowedTarget(target.value, true, ctx);
  const linkOk = isAllowedTarget(target.value, false, ctx);
  if (!asImage && !asLink) {
    return imageOk || linkOk;
  }
  return (!asImage || imageOk) && (!asLink || linkOk);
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
  const uses = collectReferenceUses(text);
  for (const target of scan.targets) {
    if (!isTargetAllowed(target, uses, ctx)) {
      out.push(finding('markdown-link', index.lineOf(target.start), target.value));
    }
  }
  for (const problem of scan.htmlProblems) {
    out.push(finding('markdown-html', index.lineOf(problem.index), problem.value));
  }
  return out.slice(0, MAX_FINDINGS);
}
