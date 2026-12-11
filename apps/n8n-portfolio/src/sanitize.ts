import {
  exceedsDepth,
  fail,
  isFiniteNumber,
  isForbiddenKey,
  isPlainObject,
  ownValue,
  type JsonObject,
} from './guards.js';
import { scrubGoogleIds } from './google-ids.js';
import { scrubWorkflowReference } from './subworkflow.js';
import { mask, scanText } from './scan.js';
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

/**
 * Einzige Top-Level-Felder, die der Sanitizer übernimmt (Allowlist, ADR 0004, Abschnitt 5).
 * Alle anderen Felder (z. B. `id`, `tags`, `description`, `parentFolder`) werden ohne Befund
 * verworfen und nie ausgegeben; die Prüfung (`check`) meldet unbekannte Felder weiterhin.
 */
export const KEPT_WORKFLOW_FIELDS: ReadonlySet<string> = new Set([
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
export const KEPT_NODE_FIELDS: ReadonlySet<string> = new Set([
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
export const BOOLEAN_NODE_FIELDS = [
  'disabled',
  'notesInFlow',
  'retryOnFail',
  'alwaysOutputData',
  'executeOnce',
  'continueOnFail',
] as const;
export const NUMBER_NODE_FIELDS = ['maxTries', 'waitBetweenTries'] as const;
export const ON_ERROR_VALUES: readonly string[] = [
  'stopWorkflow',
  'continueRegularOutput',
  'continueErrorOutput',
];

/**
 * Namen von Headern, Query-Parametern usw., deren Werte geheim sein können. Geprüft wird gegen
 * den normalisierten Namen (siehe `isSecretName`): klein, ohne `-`, `_`, `.` und Leerzeichen.
 */
const SECRET_NAME =
  /auth(?!or(?!iz))|cookie|session|apikey|accesskey|secretkey|privatekey|^x?key$|token|secret|passw|pwd|signature|credential/;
/** Objekte mit diesen Schlüsseln sind Name-zu-Wert-Tabellen (z. B. HTTP-Header). */
const NAME_VALUE_MAP_KEYS: ReadonlySet<string> = new Set(['headers', 'qs', 'query']);
/** Felder, die eine Name-zu-Wert-Tabelle als JSON-Text enthalten (HTTP-Request, "Using JSON"). */
const JSON_MAP_KEYS: ReadonlySet<string> = new Set(['jsonHeaders', 'jsonQuery']);
/** Schlüssel, die unverändert in Pfade übernommen werden; alle anderen werden maskiert. */
const SAFE_PATH_KEY = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const WEBHOOK_PATH_PLACEHOLDER = 'YOUR_WEBHOOK_PATH';
const URL_PLACEHOLDER_USERINFO = 'YOUR_USER:YOUR_PASSWORD';
const URL_TOKEN = /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'<>]+/gi;
const CREDENTIAL_TYPE = /^[A-Za-z0-9_.-]{1,100}$/;
// Längen begrenzt, damit die Suche auch bei sehr langen Texten linear bleibt (kein ReDoS).
const EMAIL = /[\p{L}\p{N}._%+-]{1,64}@([\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+)/gu;
const EXAMPLE_DOMAINS: ReadonlySet<string> = new Set(['example.com', 'example.org', 'example.net']);
const EMAIL_PLACEHOLDER = 'user@example.com';

interface Context {
  replacements: Replacement[];
  findings: Finding[];
}

function addFinding(ctx: Context, kind: FindingKind, path: string, value: string): void {
  ctx.findings.push({ kind, path, excerpt: mask(value) });
}

export function joinPath(parent: string, key: string): string {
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

/** Normalisiert Namen für den Geheimnis-Test (NFKC, unsichtbare Zeichen und Trenner entfernt). */
function isSecretName(name: string): boolean {
  const compact = name
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .toLowerCase()
    .replace(/[-_.\s]/g, '');
  return SECRET_NAME.test(compact);
}

/** Schlüssel für Pfade in Befunden: unsichere (aus der Eingabe stammende) Namen werden maskiert. */
export function pathKey(key: string, index: number): string {
  return SAFE_PATH_KEY.test(key) ? key : `[key#${String(index)}]`;
}

/** Wie `pathKey`, maskiert aber auch unauffällig aussehende Schlüssel, die selbst Treffer sind. */
export function safePathKey(key: string, index: number): string {
  return scanText(key).length === 0 ? pathKey(key, index) : `[key#${String(index)}]`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function cleanQueryParam(param: string): string {
  const eq = param.indexOf('=');
  if (eq < 0) {
    return param;
  }
  const name = param.slice(0, eq);
  const decoded = safeDecode(name);
  return isSecretName(decoded) ? `${name}=${secretPlaceholder(decoded)}` : param;
}

/**
 * Trennt Authority und Rest. Hat die URL die Form `user:pass@...` (Doppelpunkt vor dem ersten
 * `/`, `?`, `@`), endet die Authority am letzten `@`, damit `/` oder `?` im Passwort kein
 * Praefix leaken (L4). Sonst endet sie am ersten `/` oder `?`, damit eine E-Mail in der Query
 * nicht als Zugangsdaten gilt.
 */
function splitAuthority(rest: string): { authority: string; tail: string; hasUserinfo: boolean } {
  const standardEnd = rest.search(/[/?#]/);
  const end = standardEnd < 0 ? rest.length : standardEnd;
  const standard = rest.slice(0, end);
  if (standard.includes('@')) {
    return { authority: standard, tail: rest.slice(end), hasUserinfo: true };
  }
  // `host:5678/...` ist ein Port, kein Passwort.
  const isPort = /^[^/?#@:]*:\d*(?:[/?#]|$)/.test(rest);
  const firstAt = rest.indexOf('@');
  if (!isPort && standard.includes(':') && firstAt >= 0) {
    // Passwort mit `/`, `?` oder `#`: Hostende erst nach dem ersten `@` suchen.
    const hostEnd = rest.slice(firstAt + 1).search(/[/?#]/);
    const credEnd = hostEnd < 0 ? rest.length : firstAt + 1 + hostEnd;
    return { authority: rest.slice(0, credEnd), tail: rest.slice(credEnd), hasUserinfo: true };
  }
  return { authority: standard, tail: rest.slice(end), hasUserinfo: false };
}

/** Ersetzt Zugangsdaten (`user:pass@`) und geheime Query-Parameter in einer URL, Host bleibt. */
function cleanUrl(token: string): string {
  const schemeEnd = token.indexOf('://') + 3;
  const scheme = token.slice(0, schemeEnd);
  const rest = token.slice(schemeEnd);
  const { authority, tail, hasUserinfo } = splitAuthority(rest);
  const at = authority.lastIndexOf('@');
  const cleanAuthority = hasUserinfo
    ? `${URL_PLACEHOLDER_USERINFO}@${authority.slice(at + 1)}`
    : authority;
  const hash = tail.indexOf('#');
  const beforeHash = hash < 0 ? tail : tail.slice(0, hash);
  const fragment = hash < 0 ? '' : tail.slice(hash);
  const question = beforeHash.indexOf('?');
  const cleanTail =
    question < 0
      ? beforeHash
      : `${beforeHash.slice(0, question + 1)}${beforeHash
          .slice(question + 1)
          .split('&')
          .map(cleanQueryParam)
          .join('&')}`;
  return `${scheme}${cleanAuthority}${cleanTail}${fragment}`;
}

function replaceUrlSecrets(value: string, path: string, ctx: Context): string {
  const result = value.replace(URL_TOKEN, cleanUrl);
  if (result !== value) {
    ctx.replacements.push({ path, kind: 'secret-url' });
  }
  return result;
}

function replaceEmails(value: string, path: string, ctx: Context): string {
  const result = value.replace(
    EMAIL,
    (match: string, domain: string, offset: number, whole: string) => {
      const isUrlPlaceholder = whole.startsWith('YOUR_USER:', offset - 'YOUR_USER:'.length);
      if (isUrlPlaceholder || EXAMPLE_DOMAINS.has(domain.toLowerCase())) {
        return match;
      }
      return EMAIL_PLACEHOLDER;
    },
  );
  if (result !== value) {
    ctx.replacements.push({ path, kind: 'email' });
  }
  return result;
}

/** Bereinigt einen freien Text: URL-Zugangsdaten und geheime Query-Parameter, dann E-Mails. */
function cleanText(value: string, path: string, ctx: Context): string {
  return replaceEmails(replaceUrlSecrets(value, path, ctx), path, ctx);
}

/** Ersetzt den Wert (jeden Typs), falls `name` auf ein Geheimnis hindeutet; sonst bereinigt er ihn. */
function cleanNamedValue(name: string, value: unknown, path: string, ctx: Context): unknown {
  if (isSecretName(name)) {
    const placeholder = secretPlaceholder(name);
    if (value !== placeholder) {
      ctx.replacements.push({ path, kind: 'secret-header' });
    }
    return placeholder;
  }
  return cloneValue(value, path, ctx);
}

/**
 * Bereinigt eine Name-zu-Wert-Tabelle, die als JSON-Text vorliegt (`jsonHeaders`, `jsonQuery`).
 * Nicht lesbarer Text bricht ab (fail closed), da sich darin Geheimnisse verbergen könnten.
 */
function cleanJsonMap(text: string, path: string, ctx: Context): string {
  const trimmed = text.trim();
  if (trimmed === '') {
    return text;
  }
  const prefix = trimmed.startsWith('=') ? '=' : '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(prefix.length));
  } catch {
    return fail(`Expected valid JSON text at ${path}.`);
  }
  if (!isPlainObject(parsed) || exceedsDepth(parsed, MAX_DEPTH)) {
    return fail(`Expected a JSON object text at ${path}.`);
  }
  return prefix + JSON.stringify(cloneObject(parsed, path, ctx, 'headers'));
}

/**
 * Tiefe Kopie eines JSON-Werts mit Bereinigung. Verbotene Schlüssel werden nie kopiert (sie
 * werden vorher von `reportForbiddenKeys` gemeldet). Die Tiefe prüft `sanitizeWorkflow` vorab.
 */
function cloneValue(value: unknown, path: string, ctx: Context, parentKey = ''): unknown {
  if (typeof value === 'string') {
    return cleanText(value, path, ctx);
  }
  if (typeof value === 'boolean' || value === null) {
    return value;
  }
  if (typeof value === 'number') {
    return isFiniteNumber(value) ? value : fail(`Unsupported number at ${path}.`);
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).map((item, index) =>
      cloneValue(item, `${path}[${String(index)}]`, ctx),
    );
  }
  if (isPlainObject(value)) {
    return cloneObject(value, path, ctx, parentKey);
  }
  return fail(`Unsupported value type at ${path}.`);
}

function cloneObject(
  source: JsonObject,
  path: string,
  ctx: Context,
  parentKey: string,
): JsonObject {
  const pairName = ownValue(source, 'name');
  const isSecretPair = typeof pairName === 'string' && isSecretName(pairName);
  const isNameValueMap = NAME_VALUE_MAP_KEYS.has(parentKey);
  const target: JsonObject = {};
  for (const [index, [key, child]] of Object.entries(source).entries()) {
    if (isForbiddenKey(key)) {
      continue;
    }
    const childPath = joinPath(path, pathKey(key, index));
    if (isSecretPair && key === 'value') {
      target[key] = cleanNamedValue(pairName, child, childPath, ctx);
    } else if (isNameValueMap) {
      target[key] = cleanNamedValue(key, child, childPath, ctx);
    } else if (JSON_MAP_KEYS.has(key) && typeof child === 'string') {
      target[key] = cleanJsonMap(child, childPath, ctx);
    } else {
      target[key] = cloneValue(child, childPath, ctx, key);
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
      for (const [index, [key, child]] of Object.entries(value as JsonObject).entries()) {
        const childPath = joinPath(path, safePathKey(key, index));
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
  for (const [index, key] of Object.keys(source).entries()) {
    if (!kept.has(key) && !removed.has(key) && !isForbiddenKey(key)) {
      addFinding(ctx, 'unknown-field', joinPath(prefix, safePathKey(key, index)), key);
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
  for (const [index, type] of Object.keys(credentials).entries()) {
    if (isForbiddenKey(type)) {
      continue;
    }
    if (CREDENTIAL_TYPE.test(type)) {
      credentialTypes.add(type);
    } else {
      const typePath = joinPath(joinPath(path, 'credentials'), pathKey(type, index));
      addFinding(ctx, 'unknown-field', typePath, type);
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

/** Der Webhook-Pfad ist bei ungeschützten Webhooks das Geheimnis: UUID oder entfernte webhookId. */
function replaceWebhookPath(
  node: SanitizedNode,
  webhookId: unknown,
  path: string,
  ctx: Context,
): void {
  const webhookPath = node.parameters.path;
  if (typeof webhookPath !== 'string') {
    return;
  }
  const isRemovedId =
    typeof webhookId === 'string' && webhookId !== '' && webhookPath === webhookId;
  if (isRemovedId || UUID.test(webhookPath)) {
    node.parameters.path = WEBHOOK_PATH_PLACEHOLDER;
    ctx.replacements.push({
      path: joinPath(joinPath(path, 'parameters'), 'path'),
      kind: 'replacement',
    });
  }
}

/** Bereinigt auch die Schlüssel (Knotennamen), damit sie zu den bereinigten Knoten passen. */
function sanitizeConnections(raw: JsonObject, ctx: Context): JsonObject {
  const target: JsonObject = {};
  for (const [index, [key, child]] of Object.entries(raw).entries()) {
    if (isForbiddenKey(key)) {
      continue;
    }
    const path = joinPath('connections', pathKey(key, index));
    target[cleanText(key, path, ctx)] = cloneValue(child, path, ctx);
  }
  return target;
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
    id: cleanText(requireString(raw, 'id', path), joinPath(path, 'id'), ctx),
    name: cleanText(requireString(raw, 'name', path), joinPath(path, 'name'), ctx),
    type: cleanText(requireString(raw, 'type', path), joinPath(path, 'type'), ctx),
    typeVersion,
    position: readPosition(raw, path),
    parameters: cloneObject(rawParameters, joinPath(path, 'parameters'), ctx, 'parameters'),
  };
  for (const changed of scrubGoogleIds(node.parameters, joinPath(path, 'parameters'), node.type)) {
    ctx.replacements.push({ path: changed, kind: 'replacement' });
  }
  if (scrubWorkflowReference(node.parameters, node.type, typeVersion)) {
    ctx.replacements.push({
      path: joinPath(joinPath(path, 'parameters'), 'workflowId'),
      kind: 'replacement',
    });
  }
  replaceWebhookPath(node, ownValue(raw, 'webhookId'), path, ctx);
  readOptionalFields(raw, node, path);
  const notes = ownValue(raw, 'notes');
  if (typeof notes === 'string') {
    node.notes = cleanText(notes, joinPath(path, 'notes'), ctx);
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
 * Struktur oder zu tiefer Verschachtelung. Unbekannte Top-Level-Felder werden still verworfen
 * (ohne Befund); unbekannte Felder auf Node- und Settings-Ebene werden als Befund gemeldet.
 * Verbotene Schlüssel (`__proto__`, `constructor`, `prototype`) werden nie übernommen und an
 * jeder Stelle, auch in verworfenen Feldern, als Befund gemeldet.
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
  reportForbiddenKeys(raw, ctx);

  const credentialTypes = new Set<string>();
  const workflow: SanitizedWorkflow = {
    name: cleanText(name, 'name', ctx),
    nodes: (nodes as unknown[]).map((node, index) =>
      sanitizeNode(node, index, credentialTypes, ctx),
    ),
    connections: sanitizeConnections(connections, ctx),
    settings: sanitizeSettings(ownValue(raw, 'settings'), ctx),
  };
  return {
    workflow,
    requiredCredentials: [...credentialTypes].sort(),
    replacements: ctx.replacements,
    findings: ctx.findings,
  };
}
