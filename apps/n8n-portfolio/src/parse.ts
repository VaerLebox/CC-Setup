import { fail, isPlainObject, ownValue, type JsonObject } from './guards.js';
import type { AllowedValue, PortfolioManifest, SubWorkflowMeta, WorkflowMeta } from './types.js';

export const MAX_SLUG_LENGTH = 60;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Offizielles SemVer-Muster (semver.org), auf 64 Zeichen begrenzt.
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
const CREDENTIAL_TYPE = /^[A-Za-z0-9_.-]{1,100}$/;

/** Höchstens 2 Unter-Workflows pro Prototyp, Name höchstens 40 Zeichen (ADR 0006). */
export const MAX_SUB_WORKFLOWS = 2;
export const MAX_SUB_NAME_LENGTH = 40;

/** 1 bis 4 Prototypen (ADR 0005). */
export const MAX_WORKFLOWS = 4;

const LIMITS = {
  credentials: 50,
  allowedValues: 50,
  allowedPath: 300,
  allowedValue: 2000,
  allowedReason: 500,
  version: 64,
} as const;

export function isValidSlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_SLUG_LENGTH && SLUG.test(value);
}

/** Name eines Unter-Workflows: Slug-Format, höchstens 40 Zeichen (Teil von Dateinamen). */
export function isValidSubName(value: unknown): value is string {
  return isValidSlug(value) && value.length <= MAX_SUB_NAME_LENGTH;
}

function requireObject(json: unknown, label: string, allowedKeys: readonly string[]): JsonObject {
  if (!isPlainObject(json)) {
    return fail(`${label}: expected an object.`);
  }
  if (Object.keys(json).some((key) => !allowedKeys.includes(key))) {
    return fail(`${label}: contains unknown fields.`);
  }
  return json;
}

function readText(source: JsonObject, key: string, max: number, label: string): string {
  const value = ownValue(source, key);
  if (typeof value !== 'string' || value.trim() === '') {
    return fail(`${label}: "${key}" must be a non-empty string.`);
  }
  if (value.length > max) {
    return fail(`${label}: "${key}" is longer than ${String(max)} characters.`);
  }
  return value;
}

function readArray(
  source: JsonObject,
  key: string,
  max: number,
  label: string,
  min = 0,
): unknown[] {
  const value = ownValue(source, key);
  if (!Array.isArray(value)) {
    return fail(`${label}: "${key}" must be an array.`);
  }
  if (value.length < min) {
    return fail(
      `${label}: "${key}" needs at least ${String(min)} ${min === 1 ? 'entry' : 'entries'}.`,
    );
  }
  if (value.length > max) {
    return fail(`${label}: "${key}" has more than ${String(max)} entries.`);
  }
  return value as unknown[];
}

function readAllowedValue(item: unknown, label: string): AllowedValue {
  const entry = requireObject(item, `${label}: allowedValues entry`, ['path', 'value', 'reason']);
  const itemLabel = `${label}: allowedValues entry`;
  return {
    path: readText(entry, 'path', LIMITS.allowedPath, itemLabel),
    value: readText(entry, 'value', LIMITS.allowedValue, itemLabel),
    reason: readText(entry, 'reason', LIMITS.allowedReason, itemLabel),
  };
}

function readSlug(source: JsonObject, key: string, label: string): string {
  const value = ownValue(source, key);
  return isValidSlug(value)
    ? value
    : fail(
        `${label}: "${key}" must match ${String(SLUG)} and be at most ${String(MAX_SLUG_LENGTH)} characters.`,
      );
}

/** Prüft `portfolio.json`. Wirft `PortfolioInputError` bei ungültiger Eingabe. */
export function parsePortfolioManifest(json: unknown): PortfolioManifest {
  const label = 'portfolio.json';
  const source = requireObject(json, label, ['version', 'workflows']);
  const version = readText(source, 'version', LIMITS.version, label);
  if (!SEMVER.test(version)) {
    return fail(`${label}: "version" must be a SemVer version.`);
  }
  const workflows = readArray(source, 'workflows', MAX_WORKFLOWS, label, 1).map((slug) =>
    isValidSlug(slug) ? slug : fail(`${label}: "workflows" entries must be valid slugs.`),
  );
  if (new Set(workflows).size !== workflows.length) {
    return fail(`${label}: "workflows" contains duplicates.`);
  }
  return { version, workflows };
}

/**
 * Prüft `meta.json`. Mit `folderName` wird zusätzlich geprüft, dass der Slug dem Ordnernamen
 * entspricht. Wirft `PortfolioInputError` bei ungültiger Eingabe.
 */
export function parseWorkflowMeta(json: unknown, folderName?: string): WorkflowMeta {
  const label = 'meta.json';
  const source = requireObject(json, label, [
    'slug',
    'requiredCredentials',
    'origin',
    'allowedValues',
    'subWorkflows',
  ]);
  const slug = readSlug(source, 'slug', label);
  if (folderName !== undefined && slug !== folderName) {
    return fail(`${label}: "slug" must equal the folder name.`);
  }
  const origin = ownValue(source, 'origin');
  if (origin !== 'thesis' && origin !== 'new') {
    return fail(`${label}: "origin" must be "thesis" or "new".`);
  }
  const subWorkflows = ownValue(source, 'subWorkflows');
  return {
    slug,
    requiredCredentials: readCredentials(source, label),
    origin,
    allowedValues: readArray(source, 'allowedValues', LIMITS.allowedValues, label).map((item) =>
      readAllowedValue(item, label),
    ),
    ...(subWorkflows === undefined ? {} : { subWorkflows: readSubWorkflows(source, label) }),
  };
}

function readCredentials(source: JsonObject, label: string): string[] {
  return readArray(source, 'requiredCredentials', LIMITS.credentials, label).map((type) =>
    typeof type === 'string' && CREDENTIAL_TYPE.test(type)
      ? type
      : fail(`${label}: "requiredCredentials" entries must be credential type names.`),
  );
}

/** `subWorkflows`: höchstens 2, Name gültig, eindeutig und aufsteigend sortiert (ADR 0006). */
function readSubWorkflows(source: JsonObject, label: string): SubWorkflowMeta[] {
  const entries = readArray(source, 'subWorkflows', MAX_SUB_WORKFLOWS, label).map((item) => {
    const itemLabel = `${label}: subWorkflows entry`;
    const entry = requireObject(item, itemLabel, ['name', 'requiredCredentials']);
    const name = ownValue(entry, 'name');
    if (!isValidSubName(name)) {
      return fail(
        `${itemLabel}: "name" must be a slug of at most ${String(MAX_SUB_NAME_LENGTH)} characters.`,
      );
    }
    return { name, requiredCredentials: readCredentials(entry, itemLabel) };
  });
  entries.forEach((entry, index) => {
    if (index > 0 && (entries[index - 1]?.name ?? '') >= entry.name) {
      fail(`${label}: "subWorkflows" must be unique and sorted by name.`);
    }
  });
  return entries;
}
