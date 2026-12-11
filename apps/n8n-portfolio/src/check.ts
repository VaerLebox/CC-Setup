import {
  exceedsDepth,
  isFiniteNumber,
  isForbiddenKey,
  isPlainObject,
  ownValue,
  type JsonObject,
} from './guards.js';
import {
  BOOLEAN_NODE_FIELDS,
  KEPT_NODE_FIELDS,
  KEPT_WORKFLOW_FIELDS,
  MAX_DEPTH,
  NUMBER_NODE_FIELDS,
  ON_ERROR_VALUES,
  joinPath,
  safePathKey,
} from './sanitize.js';
import { scrubGoogleIds } from './google-ids.js';
import { checkWorkflowReferences } from './subworkflow.js';
import { UUID_ONLY, mask, scanText, type Hit } from './scan.js';
import type { Finding, FindingKind, WorkflowMeta } from './types.js';

/** Größtes erlaubtes Dokument (ADR 0004, Abschnitt 5): 1 MB. */
export const MAX_DOCUMENT_BYTES = 1024 * 1024;
/** Mehr Befunde braucht niemand; schützt vor riesigen Ausgaben (jeder Befund bricht ab). */
const MAX_FINDINGS = 500;
/**
 * Nur diese Arten lassen sich über `allowedValues` freigeben. Geheimnisse (`secret-pattern`,
 * `high-entropy`) nie: ein Agent könnte sonst einen echten Schlüssel freigeben (N-T5).
 * `private-url` ebenfalls nie: in einem öffentlichen Schaufenster gibt es dafür keinen Grund (N-E3).
 */
export const ALLOWABLE_KINDS: ReadonlySet<FindingKind> = new Set([
  'email',
  'unknown-host',
  'local-path',
  'ip-address',
]);

/** Eine Ausnahme gilt nur für kurze Strings, damit ein Prüfer sie wirklich lesen kann (M1). */
const MAX_EXCEPTION_LENGTH = 300;
/** Ausnahmen für Zeilen der README des Prototyps (`README.md:<zeile>`); prüft `checkMarkdown`. */
export const README_EXCEPTION_PATH = /^README\.md:([1-9]\d{0,5})$/;
/** Ausnahmen für einen Unter-Workflow: `sub-<name>.json:<JSON-Pfad>` (ADR 0006). */
const SUB_EXCEPTION_PATH = /^(sub-[a-z0-9]+(?:-[a-z0-9]+)*\.json):(.+)$/;
const WEBHOOK_PATH = /^nodes\[\d+\]\.parameters\.path$/;

interface TextEntry {
  path: string;
  text: string;
  isKey: boolean;
}

function finding(kind: FindingKind, path: string, value: string): Finding {
  return { kind, path, excerpt: mask(value) };
}

/** Sammelt alle Strings (Werte und Schlüssel) iterativ; meldet verbotene Schlüssel. */
function collectTexts(root: unknown): { entries: TextEntry[]; forbidden: Finding[] } {
  const entries: TextEntry[] = [];
  const forbidden: Finding[] = [];
  const queue: { value: unknown; path: string }[] = [{ value: root, path: '' }];
  for (let i = 0; i < queue.length; i++) {
    const { value, path } = queue[i] ?? { value: undefined, path: '' };
    if (typeof value === 'string') {
      entries.push({ path, text: value, isKey: false });
    } else if (Array.isArray(value)) {
      (value as unknown[]).forEach((child, index) => {
        queue.push({ value: child, path: `${path}[${String(index)}]` });
      });
    } else if (typeof value === 'object' && value !== null) {
      for (const [index, [key, child]] of Object.entries(value as JsonObject).entries()) {
        const childPath = joinPath(path, safePathKey(key, index));
        entries.push({ path: `${childPath}(key)`, text: key, isKey: true });
        if (isForbiddenKey(key)) {
          forbidden.push(finding('unknown-field', childPath, key));
        }
        queue.push({ value: child, path: childPath });
      }
    }
  }
  return { entries, forbidden };
}

function isNumberPair(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    (value as unknown[]).every((item) => isFiniteNumber(item))
  );
}

function checkNodeStructure(node: unknown, path: string, out: Finding[]): void {
  if (!isPlainObject(node)) {
    out.push(finding('unknown-field', path, typeof node));
    return;
  }
  for (const [index, key] of Object.keys(node).entries()) {
    if (!KEPT_NODE_FIELDS.has(key)) {
      out.push(finding('unknown-field', joinPath(path, safePathKey(key, index)), key));
    }
  }
  const invalid = (key: string, ok: boolean): void => {
    if (!ok) {
      out.push(finding('unknown-field', joinPath(path, key), key));
    }
  };
  for (const key of ['id', 'name', 'type']) {
    invalid(key, typeof ownValue(node, key) === 'string');
  }
  invalid('typeVersion', isFiniteNumber(ownValue(node, 'typeVersion')));
  invalid('position', isNumberPair(ownValue(node, 'position')));
  invalid('parameters', isPlainObject(ownValue(node, 'parameters')));
  const notes = ownValue(node, 'notes');
  invalid('notes', notes === undefined || typeof notes === 'string');
  for (const key of BOOLEAN_NODE_FIELDS) {
    const value = ownValue(node, key);
    invalid(key, value === undefined || typeof value === 'boolean');
  }
  for (const key of NUMBER_NODE_FIELDS) {
    const value = ownValue(node, key);
    invalid(key, value === undefined || isFiniteNumber(value));
  }
  const onError = ownValue(node, 'onError');
  invalid('onError', onError === undefined || ON_ERROR_VALUES.includes(onError as string));
}

/** Prüft, dass die Struktur genau der Allowlist des Sanitizers entspricht. */
function checkStructure(workflow: unknown): Finding[] {
  if (!isPlainObject(workflow)) {
    return [finding('unknown-field', '', typeof workflow)];
  }
  const out: Finding[] = [];
  for (const [index, key] of Object.keys(workflow).entries()) {
    if (!KEPT_WORKFLOW_FIELDS.has(key)) {
      out.push(finding('unknown-field', safePathKey(key, index), key));
    }
  }
  const nodes = ownValue(workflow, 'nodes');
  const settings = ownValue(workflow, 'settings');
  const invalid = (key: string, ok: boolean): void => {
    if (!ok) {
      out.push(finding('unknown-field', key, key));
    }
  };
  invalid('name', typeof ownValue(workflow, 'name') === 'string');
  invalid('nodes', Array.isArray(nodes));
  invalid('connections', isPlainObject(ownValue(workflow, 'connections')));
  invalid('settings', isPlainObject(settings));
  if (Array.isArray(nodes)) {
    (nodes as unknown[]).forEach((node, index) => {
      checkNodeStructure(node, `nodes[${String(index)}]`, out);
    });
  }
  if (isPlainObject(settings)) {
    for (const [index, key] of Object.keys(settings).entries()) {
      const order = ownValue(settings, key);
      if (key !== 'executionOrder' || (order !== 'v0' && order !== 'v1')) {
        out.push(finding('unknown-field', joinPath('settings', safePathKey(key, index)), key));
      }
    }
  }
  return out;
}

/** Meldet echte Google-Ressourcen-IDs und zwischengespeicherte Titel/URLs (nie den Wert). */
function checkGoogleIds(workflow: unknown): Finding[] {
  const nodes = isPlainObject(workflow) ? ownValue(workflow, 'nodes') : undefined;
  if (!Array.isArray(nodes)) {
    return [];
  }
  return (nodes as unknown[]).flatMap((node, index) => {
    const type = isPlainObject(node) ? ownValue(node, 'type') : undefined;
    const parameters = isPlainObject(node) ? ownValue(node, 'parameters') : undefined;
    if (typeof type !== 'string') {
      return [];
    }
    const base = `nodes[${String(index)}].parameters`;
    return scrubGoogleIds(structuredClone(parameters), base, type).map((path) =>
      finding('google-id', path, 'resource id'),
    );
  });
}

/** Zählt verschiedene Trefferwerte, auch solche innerhalb eines längeren Treffers. */
function distinctHits(hits: readonly Hit[]): number {
  return new Set(hits.map((hit) => hit.value)).size;
}

/** Eine Ausnahme ist nur gültig bei kurzem String, genau einem Treffer und freigebbarer Art. */
export function isValidException(text: string, hits: readonly Hit[]): boolean {
  return (
    text.length <= MAX_EXCEPTION_LENGTH &&
    distinctHits(hits) === 1 &&
    hits.every((hit) => ALLOWABLE_KINDS.has(hit.kind))
  );
}

function exceptionId(path: string, value: string): string {
  return `${path}\u0000${value}`;
}

/** Zu welcher Datei gehört eine Ausnahme, und welcher JSON-Pfad gilt darin? (U7) */
function exceptionScope(path: string): { file: string; jsonPath: string } {
  const sub = SUB_EXCEPTION_PATH.exec(path);
  return sub === null
    ? { file: 'workflow.json', jsonPath: path }
    : { file: sub[1] ?? '', jsonPath: sub[2] ?? '' };
}

/**
 * Prüft jede Ausnahme dieser Datei: Pfad und Wert müssen existieren, und es darf kein Geheimnis
 * sein. Ausnahmen für andere Dateien prüft deren Aufruf; ein Unter-Workflow ohne Eintrag in
 * `meta.subWorkflows` ist beim Haupt-Workflow ein Befund.
 */
function checkExceptions(
  meta: WorkflowMeta,
  file: string,
  texts: ReadonlyMap<string, string>,
  hitsByPath: ReadonlyMap<string, Hit[]>,
): Finding[] {
  const out: Finding[] = [];
  const subFiles = new Set((meta.subWorkflows ?? []).map((sub) => `sub-${sub.name}.json`));
  meta.allowedValues.forEach((entry, index) => {
    if (README_EXCEPTION_PATH.test(entry.path)) {
      return;
    }
    const scope = exceptionScope(entry.path);
    const unknownSub = file === 'workflow.json' && scope.file !== file && !subFiles.has(scope.file);
    if (scope.file !== file && !unknownSub) {
      return;
    }
    const path = `allowedValues[${String(index)}]`;
    if (
      unknownSub ||
      texts.get(scope.jsonPath) !== entry.value ||
      !isValidException(entry.value, hitsByPath.get(scope.jsonPath) ?? [])
    ) {
      out.push(finding('invalid-exception', path, entry.value));
    }
  });
  return out;
}

/**
 * Prüft einen bereinigten Workflow fail-closed (ADR 0004, Abschnitt 5). Reine Funktion.
 *
 * `file` ist `workflow.json` oder `sub-<name>.json`; Ausnahmen gelten nur für ihre eigene Datei.
 * Liefert maskierte Befunde mit JSON-Pfad. Ausnahmen aus `meta.allowedValues` gelten nur für
 * ungefährliche Arten, mit exaktem Pfad und exaktem Wert; veraltete oder unzulässige
 * Ausnahmen sind selbst ein Befund.
 */
export function checkWorkflow(
  workflow: unknown,
  meta: WorkflowMeta,
  file = 'workflow.json',
): Finding[] {
  if (exceedsDepth(workflow, MAX_DEPTH)) {
    return [finding('unknown-field', '', 'too deeply nested')];
  }
  // `JSON.stringify(undefined)` liefert zur Laufzeit `undefined`.
  const serialized = JSON.stringify(workflow) as string | undefined;
  if (Buffer.byteLength(serialized ?? '') > MAX_DOCUMENT_BYTES) {
    return [finding('too-large', '', 'document')];
  }
  const { entries, forbidden } = collectTexts(workflow);
  const findings = [
    ...checkStructure(workflow),
    ...forbidden,
    ...checkGoogleIds(workflow),
    ...checkWorkflowReferences(workflow),
  ];

  const allowed = new Set(
    meta.allowedValues
      .filter((item) => exceptionScope(item.path).file === file)
      .map((item) => exceptionId(exceptionScope(item.path).jsonPath, item.value)),
  );
  const texts = new Map<string, string>();
  const hitsByPath = new Map<string, Hit[]>();
  for (const entry of entries) {
    const hits = scanText(entry.text);
    if (!entry.isKey) {
      texts.set(entry.path, entry.text);
      hitsByPath.set(entry.path, hits);
    }
    const isAllowed =
      !entry.isKey &&
      allowed.has(exceptionId(entry.path, entry.text)) &&
      isValidException(entry.text, hits);
    if (!isAllowed) {
      findings.push(...hits.map((hit) => finding(hit.kind, entry.path, hit.value)));
    }
    if (!entry.isKey && WEBHOOK_PATH.test(entry.path) && UUID_ONLY.test(entry.text)) {
      findings.push(finding('high-entropy', entry.path, entry.text));
    }
  }
  findings.push(...checkExceptions(meta, file, texts, hitsByPath));
  return findings.slice(0, MAX_FINDINGS);
}

/** Arten, die für Begleittexte gelten (meta.json, portfolio.json, CHANGELOG.md; N-I2). */
export const COMPANION_KINDS: ReadonlySet<FindingKind> = new Set([
  'secret-pattern',
  'high-entropy',
  'email',
  'private-url',
  'local-path',
  'ip-address',
  'workflow-reference',
]);

function companionFindings(path: string, text: string): Finding[] {
  return scanText(text)
    .filter((hit) => COMPANION_KINDS.has(hit.kind))
    .map((hit) => finding(hit.kind, path, hit.value));
}

/**
 * Prüft alle Strings (Werte und Schlüssel) eines JSON-Dokuments, z. B. `meta.json` oder
 * `portfolio.json`, auf Geheimnisse und persönliche Daten. `ignorePaths` nimmt Pfade aus
 * (nur für `allowedValues[n].value`, das den freigegebenen Wert selbst enthält).
 */
export function checkJsonTexts(
  root: unknown,
  ignorePaths: ReadonlySet<string> = new Set(),
): Finding[] {
  if (exceedsDepth(root, MAX_DEPTH)) {
    return [finding('unknown-field', '', 'too deeply nested')];
  }
  // Ausgenommene Pfade (freigegebene Werte) werden nur auf `workflow-reference` geprüft: nie freigebbar.
  const findings = collectTexts(root).entries.flatMap((entry) =>
    companionFindings(entry.path, entry.text).filter(
      (item) => !ignorePaths.has(entry.path) || item.kind === 'workflow-reference',
    ),
  );
  return findings.slice(0, MAX_FINDINGS);
}

/** Prüft einen Freitext zeilenweise (z. B. `CHANGELOG.md`); der Pfad ist `line <n>`. */
export function checkPlainText(text: string): Finding[] {
  const findings = text
    .split(/\r\n|\r|\n/)
    .flatMap((line, index) => companionFindings(`line ${String(index + 1)}`, line));
  return findings.slice(0, MAX_FINDINGS);
}
