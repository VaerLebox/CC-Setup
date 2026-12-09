import {
  exceedsDepth,
  fail,
  isFiniteNumber,
  isForbiddenKey,
  isPlainObject,
  ownValue,
  type JsonObject,
} from './guards.js';
import type {
  Finding,
  FindingKind,
  OnError,
  Replacement,
  SanitizedNode,
  SanitizedWorkflow,
  SanitizeResult,
} from './types.js';

/** Maximale Verschachtelungstiefe der Rohdaten; tiefere Eingaben werden abgelehnt. */
export const MAX_DEPTH = 64;

/** Felder, die der Sanitizer bewusst und ohne Befund entfernt (ADR 0004, Abschnitt 5). */
const REMOVED_WORKFLOW_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'active',
  'isArchived',
  'createdAt',
  'updatedAt',
  'staticData',
  'pinData',
  'versionId',
  'activeVersionId',
  'activeVersion',
  'versionCounter',
  'meta',
  'tags',
  'shared',
  'nodeGroups',
]);
const KEPT_WORKFLOW_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'nodes',
  'connections',
  'settings',
]);
const REMOVED_NODE_FIELDS: ReadonlySet<string> = new Set([
  'credentials',
  'webhookId',
  'extendsCredential',
  'customTelemetryTags',
]);
const KEPT_NODE_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'type',
  'typeVersion',
  'position',
  'parameters',
  'disabled',
  'notes',
  'notesInFlow',
  'retryOnFail',
  'maxTries',
  'waitBetweenTries',
  'alwaysOutputData',
  'executeOnce',
  'onError',
  'continueOnFail',
]);
const BOOLEAN_NODE_FIELDS = [
  'disabled',
  'notesInFlow',
  'retryOnFail',
  'alwaysOutputData',
  'executeOnce',
  'continueOnFail',
] as const;
const NUMBER_NODE_FIELDS = ['maxTries', 'waitBetweenTries'] as const;
const ON_ERROR_VALUES: readonly string[] = [
  'stopWorkflow',
  'continueRegularOutput',
  'continueErrorOutput',
];

/** Namen von Headern, Query-Parametern usw., deren Werte geheim sein können. */
const SECRET_NAME = /authorization|cookie|api[-_ ]?key|token|secret|password/i;
/** Objekte mit diesen Schlüsseln sind Name-zu-Wert-Tabellen (z. B. HTTP-Header). */
const NAME_VALUE_MAP_KEYS: ReadonlySet<string> = new Set(['headers', 'qs', 'query']);
const CREDENTIAL_TYPE = /^[A-Za-z0-9_.-]{1,100}$/;
// Längen begrenzt, damit die Suche auch bei sehr langen Texten linear bleibt (kein ReDoS).
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+)/g;
const EXAMPLE_DOMAINS: ReadonlySet<string> = new Set(['example.com', 'example.org', 'example.net']);
const EMAIL_PLACEHOLDER = 'user@example.com';

interface Context {
  replacements: Replacement[];
  findings: Finding[];
}

/** Maskierte Darstellung für Befunde: erste 4 Zeichen + Länge. */
function mask(value: string): string {
  return `${value.slice(0, 4)}…(${String(value.length)})`;
}

function addFinding(ctx: Context, kind: FindingKind, path: string, value: string): void {
  ctx.findings.push({ kind, path, excerpt: mask(value) });
}

function joinPath(parent: string, key: string): string {
  return parent === '' ? key : `${parent}.${key}`;
}

function secretPlaceholder(name: string): string {
  const upper = name
    .slice(0, 40)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  let start = 0;
  let end = upper.length;
  while (start < end && upper.charAt(start) === '_') start++;
  while (end > start && upper.charAt(end - 1) === '_') end--;
  const core = upper.slice(start, end);
  return `YOUR_${core === '' ? 'SECRET' : core}`;
}

function replaceEmails(value: string, path: string, ctx: Context): string {
  const result = value.replace(EMAIL, (match: string, domain: string) => {
    if (EXAMPLE_DOMAINS.has(domain.toLowerCase())) {
      return match;
    }
    return EMAIL_PLACEHOLDER;
  });
  if (result !== value) {
    ctx.replacements.push({ path, kind: 'email' });
  }
  return result;
}

/** Ersetzt den Wert, falls `name` auf ein Geheimnis hindeutet; sonst bereinigt er nur E-Mails. */
function cleanNamedValue(name: string, value: unknown, path: string, ctx: Context): unknown {
  if (typeof value === 'string' && SECRET_NAME.test(name)) {
    const placeholder = secretPlaceholder(name);
    if (value !== placeholder) {
      ctx.replacements.push({ path, kind: 'secret-header' });
    }
    return placeholder;
  }
  return cloneValue(value, path, ctx, 0);
}

/**
 * Tiefe Kopie eines JSON-Werts mit Bereinigung. Verbotene Schlüssel werden nie kopiert (sie
 * werden vorher von `reportForbiddenKeys` gemeldet). Die Tiefe wird zusätzlich hier begrenzt.
 */
function cloneValue(
  value: unknown,
  path: string,
  ctx: Context,
  depth: number,
  parentKey = '',
): unknown {
  if (depth > MAX_DEPTH) {
    return fail('Input exceeds the maximum nesting depth.');
  }
  if (typeof value === 'string') {
    return replaceEmails(value, path, ctx);
  }
  if (typeof value === 'boolean' || value === null) {
    return value;
  }
  if (typeof value === 'number') {
    return isFiniteNumber(value) ? value : fail(`Unsupported number at ${path}.`);
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).map((item, index) =>
      cloneValue(item, `${path}[${String(index)}]`, ctx, depth + 1),
    );
  }
  if (isPlainObject(value)) {
    return cloneObject(value, path, ctx, depth, parentKey);
  }
  return fail(`Unsupported value type at ${path}.`);
}

function cloneObject(
  source: JsonObject,
  path: string,
  ctx: Context,
  depth: number,
  parentKey: string,
): JsonObject {
  const pairName = ownValue(source, 'name');
  const isSecretPair = typeof pairName === 'string' && SECRET_NAME.test(pairName);
  const isNameValueMap = NAME_VALUE_MAP_KEYS.has(parentKey);
  const target: JsonObject = {};
  for (const [key, child] of Object.entries(source)) {
    if (isForbiddenKey(key)) {
      continue;
    }
    const childPath = joinPath(path, key);
    if (isSecretPair && key === 'value') {
      target[key] = cleanNamedValue(pairName, child, childPath, ctx);
    } else if (isNameValueMap) {
      target[key] = cleanNamedValue(key, child, childPath, ctx);
    } else {
      target[key] = cloneValue(child, childPath, ctx, depth + 1, key);
    }
  }
  return target;
}

/** Meldet verbotene Schlüssel an jeder Stelle der Rohdaten (auch in entfernten Feldern). */
function reportForbiddenKeys(root: unknown, ctx: Context): void {
  const stack: { value: unknown; path: string }[] = [{ value: root, path: '' }];
  const found: Finding[] = [];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, path } = item;
    if (Array.isArray(value)) {
      (value as unknown[]).forEach((child, index) => {
        stack.push({ value: child, path: `${path}[${String(index)}]` });
      });
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, child] of Object.entries(value as JsonObject)) {
        const childPath = joinPath(path, key);
        if (isForbiddenKey(key)) {
          found.push({ kind: 'unknown-field', path: childPath, excerpt: mask(key) });
        }
        stack.push({ value: child, path: childPath });
      }
    }
  }
  ctx.findings.push(...found.sort((a, b) => a.path.localeCompare(b.path)));
}

function reportUnknownFields(
  source: JsonObject,
  kept: ReadonlySet<string>,
  removed: ReadonlySet<string>,
  prefix: string,
  ctx: Context,
): void {
  for (const key of Object.keys(source)) {
    if (!kept.has(key) && !removed.has(key) && !isForbiddenKey(key)) {
      addFinding(ctx, 'unknown-field', joinPath(prefix, key), key);
    }
  }
}

function requireString(source: JsonObject, key: string, path: string): string {
  const value = ownValue(source, key);
  return typeof value === 'string' ? value : fail(`Expected a string at ${joinPath(path, key)}.`);
}

function readPosition(source: JsonObject, path: string): [number, number] {
  const value = ownValue(source, 'position');
  const [x, y] = Array.isArray(value) ? (value as unknown[]) : [];
  if (!Array.isArray(value) || value.length !== 2 || !isFiniteNumber(x) || !isFiniteNumber(y)) {
    return fail(`Expected [x, y] at ${joinPath(path, 'position')}.`);
  }
  return [x, y];
}

function collectCredentialTypes(
  source: JsonObject,
  path: string,
  credentialTypes: Set<string>,
  ctx: Context,
): void {
  const credentials = ownValue(source, 'credentials');
  if (credentials === undefined) {
    return;
  }
  if (!isPlainObject(credentials)) {
    return fail(`Expected an object at ${joinPath(path, 'credentials')}.`);
  }
  for (const type of Object.keys(credentials)) {
    if (isForbiddenKey(type)) {
      continue;
    }
    if (CREDENTIAL_TYPE.test(type)) {
      credentialTypes.add(type);
    } else {
      addFinding(ctx, 'unknown-field', joinPath(joinPath(path, 'credentials'), type), type);
    }
  }
}

function readOptionalFields(source: JsonObject, node: SanitizedNode, path: string): void {
  for (const key of BOOLEAN_NODE_FIELDS) {
    const value = ownValue(source, key);
    if (typeof value === 'boolean') {
      node[key] = value;
    } else if (value !== undefined) {
      fail(`Expected a boolean at ${joinPath(path, key)}.`);
    }
  }
  for (const key of NUMBER_NODE_FIELDS) {
    const value = ownValue(source, key);
    if (isFiniteNumber(value)) {
      node[key] = value;
    } else if (value !== undefined) {
      fail(`Expected a number at ${joinPath(path, key)}.`);
    }
  }
  const onError = ownValue(source, 'onError');
  if (typeof onError === 'string' && ON_ERROR_VALUES.includes(onError)) {
    node.onError = onError as OnError;
  } else if (onError !== undefined) {
    fail(`Invalid value at ${joinPath(path, 'onError')}.`);
  }
}

function sanitizeNode(
  raw: unknown,
  index: number,
  credentialTypes: Set<string>,
  ctx: Context,
): SanitizedNode {
  const path = `nodes[${String(index)}]`;
  if (!isPlainObject(raw)) {
    return fail(`Expected an object at ${path}.`);
  }
  reportUnknownFields(raw, KEPT_NODE_FIELDS, REMOVED_NODE_FIELDS, path, ctx);
  collectCredentialTypes(raw, path, credentialTypes, ctx);

  const typeVersion = ownValue(raw, 'typeVersion');
  if (!isFiniteNumber(typeVersion)) {
    return fail(`Expected a number at ${joinPath(path, 'typeVersion')}.`);
  }
  const rawParameters = ownValue(raw, 'parameters') ?? {};
  if (!isPlainObject(rawParameters)) {
    return fail(`Expected an object at ${joinPath(path, 'parameters')}.`);
  }
  const node: SanitizedNode = {
    id: requireString(raw, 'id', path),
    name: requireString(raw, 'name', path),
    type: requireString(raw, 'type', path),
    typeVersion,
    position: readPosition(raw, path),
    parameters: cloneObject(rawParameters, joinPath(path, 'parameters'), ctx, 0, 'parameters'),
  };
  readOptionalFields(raw, node, path);
  const notes = ownValue(raw, 'notes');
  if (typeof notes === 'string') {
    node.notes = replaceEmails(notes, joinPath(path, 'notes'), ctx);
  } else if (notes !== undefined) {
    fail(`Expected a string at ${joinPath(path, 'notes')}.`);
  }
  return node;
}

function sanitizeSettings(raw: unknown, ctx: Context): SanitizedWorkflow['settings'] {
  if (!isPlainObject(raw)) {
    return {};
  }
  const order = ownValue(raw, 'executionOrder');
  if (order === 'v0' || order === 'v1') {
    return { executionOrder: order };
  }
  if (order !== undefined) {
    addFinding(
      ctx,
      'unknown-field',
      'settings.executionOrder',
      typeof order === 'string' ? order : typeof order,
    );
  }
  return {};
}

/**
 * Bereinigt einen rohen n8n-Export nach der Allowlist aus ADR 0004, Abschnitt 5.
 *
 * Reine Funktion: verändert die Eingabe nie. Wirft `PortfolioInputError` bei unbrauchbarer
 * Struktur oder zu tiefer Verschachtelung. Unbekannte Felder und verbotene Schlüssel
 * (`__proto__`, `constructor`, `prototype`) werden nie übernommen und als Befund gemeldet.
 */
export function sanitizeWorkflow(raw: unknown): SanitizeResult {
  if (exceedsDepth(raw, MAX_DEPTH)) {
    return fail(`Input exceeds the maximum nesting depth of ${String(MAX_DEPTH)}.`);
  }
  if (!isPlainObject(raw)) {
    return fail('Expected a workflow object.');
  }
  const name = ownValue(raw, 'name');
  const nodes = ownValue(raw, 'nodes');
  const connections = ownValue(raw, 'connections');
  if (typeof name !== 'string') {
    return fail('Expected a string at name.');
  }
  if (!Array.isArray(nodes)) {
    return fail('Expected an array at nodes.');
  }
  if (!isPlainObject(connections)) {
    return fail('Expected an object at connections.');
  }

  const ctx: Context = { replacements: [], findings: [] };
  reportUnknownFields(raw, KEPT_WORKFLOW_FIELDS, REMOVED_WORKFLOW_FIELDS, '', ctx);
  reportForbiddenKeys(raw, ctx);

  const credentialTypes = new Set<string>();
  const workflow: SanitizedWorkflow = {
    name,
    nodes: (nodes as unknown[]).map((node, index) =>
      sanitizeNode(node, index, credentialTypes, ctx),
    ),
    connections: cloneObject(connections, 'connections', ctx, 0, 'connections'),
    settings: sanitizeSettings(ownValue(raw, 'settings'), ctx),
  };
  return {
    workflow,
    requiredCredentials: [...credentialTypes].sort(),
    replacements: ctx.replacements,
    findings: ctx.findings,
  };
}
