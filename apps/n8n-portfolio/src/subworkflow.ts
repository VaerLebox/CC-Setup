import { isPlainObject, ownValue, type JsonObject } from './guards.js';
import { mask } from './scan.js';
import type { Finding } from './types.js';

/** Knoten, die einen anderen Workflow aufrufen; nur hier leert der Bereiniger `workflowId`. */
export const EXECUTE_WORKFLOW_TYPE = 'n8n-nodes-base.executeWorkflow';
export const TOOL_WORKFLOW_TYPE = '@n8n/n8n-nodes-langchain.toolWorkflow';
export const EXECUTE_TRIGGER_TYPE = 'n8n-nodes-base.executeWorkflowTrigger';
const CALLER_TYPES: ReadonlySet<string> = new Set([EXECUTE_WORKFLOW_TYPE, TOOL_WORKFLOW_TYPE]);
/** Felder, die einen ganzen Workflow als Text oder Verweis auf eine Datei/URL enthalten (U1). */
const EMBEDDED_KEYS: ReadonlySet<string> = new Set(['workflowJson', 'workflowPath', 'workflowUrl']);
/** Auslöser ohne `Trigger` im Typnamen (ältere n8n-Versionen). */
const LEGACY_TRIGGERS: ReadonlySet<string> = new Set([
  'n8n-nodes-base.webhook',
  'n8n-nodes-base.cron',
  'n8n-nodes-base.interval',
  'n8n-nodes-base.start',
]);

function reference(path: string, value: string): Finding {
  return { kind: 'workflow-reference', path, excerpt: mask(value) };
}

/** Knoten als `{ index, type, name, parameters }`; kaputte Knoten meldet die Strukturprüfung. */
export interface NodeView {
  index: number;
  type: string;
  name: string;
  parameters: JsonObject;
}

export function nodesOf(workflow: unknown): NodeView[] {
  const nodes = isPlainObject(workflow) ? ownValue(workflow, 'nodes') : undefined;
  if (!Array.isArray(nodes)) {
    return [];
  }
  return (nodes as unknown[]).flatMap((node, index) => {
    const type = isPlainObject(node) ? ownValue(node, 'type') : undefined;
    const name = isPlainObject(node) ? ownValue(node, 'name') : undefined;
    const parameters = isPlainObject(node) ? ownValue(node, 'parameters') : undefined;
    return typeof type === 'string' && typeof name === 'string' && isPlainObject(parameters)
      ? [{ index, type, name, parameters }]
      : [];
  });
}

/** Ist `workflowId` leer oder die leere Auswahl `{ __rl, mode: "list", value: "", cachedResultName }`? */
function isClearedWorkflowId(value: unknown): boolean {
  if (value === '') {
    return true;
  }
  if (!isPlainObject(value)) {
    return false;
  }
  const name = ownValue(value, 'cachedResultName');
  return (
    Object.keys(value).every((key) =>
      ['__rl', 'mode', 'value', 'cachedResultName'].includes(key),
    ) &&
    ownValue(value, '__rl') === true &&
    ownValue(value, 'mode') === 'list' &&
    ownValue(value, 'value') === '' &&
    (name === undefined || typeof name === 'string')
  );
}

interface KeyHit {
  path: string;
  kind: 'embedded' | 'workflowId';
}

/**
 * Findet verbotene Schlüssel (`workflowJson` usw.) und nicht geleerte `workflowId` an beliebiger
 * Stelle der Parameter (auch verschachtelt).
 */
function referenceKeyHits(parameters: JsonObject, base: string): KeyHit[] {
  const found: KeyHit[] = [];
  const stack: { value: unknown; path: string }[] = [{ value: parameters, path: base }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    if (Array.isArray(item.value)) {
      (item.value as unknown[]).forEach((child, index) => {
        stack.push({ value: child, path: `${item.path}[${String(index)}]` });
      });
    } else if (isPlainObject(item.value)) {
      for (const [index, [key, child]] of Object.entries(item.value).entries()) {
        // Schlüssel aus der Eingabe erscheinen nie im Pfad, nur die bekannten Namen.
        const known = EMBEDDED_KEYS.has(key) || key === 'workflowId';
        const path = `${item.path}.${known ? key : `[key#${String(index)}]`}`;
        if (EMBEDDED_KEYS.has(key)) {
          found.push({ path, kind: 'embedded' });
        } else if (key === 'workflowId' && !isClearedWorkflowId(child)) {
          found.push({ path, kind: 'workflowId' });
        }
        stack.push({ value: child, path });
      }
    }
  }
  return found;
}

/**
 * Prüft Verweise auf andere Workflows (ADR 0006, Abschnitt 4; U1, U2) nach Schlüssel, nicht nur
 * nach Knotentyp: `parameters.source` nur `database` (oder fehlend), kein eingebetteter Workflow,
 * `parameters.workflowId` leer. Reine Funktion; Werte erscheinen nur maskiert.
 */
export function checkWorkflowReferences(workflow: unknown): Finding[] {
  const out: Finding[] = [];
  for (const node of nodesOf(workflow)) {
    const base = `nodes[${String(node.index)}].parameters`;
    const source = ownValue(node.parameters, 'source');
    if (source !== undefined && source !== 'database') {
      out.push(reference(`${base}.source`, typeof source === 'string' ? source : typeof source));
    }
    out.push(
      ...referenceKeyHits(node.parameters, base).map((hit) => reference(hit.path, hit.kind)),
    );
  }
  return out;
}

/**
 * Leert `workflowId` in Execute-/Tool-Workflow-Knoten (U2): Version 1 als Text `""`, sonst die
 * leere Auswahl mit `cachedResultName`; `cachedResultUrl` fällt weg. Ausdrücke (`=…`) bleiben
 * stehen, damit `check` sie meldet. Eingebettetes JSON wird nie angefasst. Gibt zurück, ob etwas
 * geändert wurde.
 */
export function scrubWorkflowReference(
  parameters: JsonObject,
  type: string,
  typeVersion: number,
): boolean {
  const current = ownValue(parameters, 'workflowId');
  if (!CALLER_TYPES.has(type) || current === undefined || isClearedWorkflowId(current)) {
    return false;
  }
  const value = isPlainObject(current) ? ownValue(current, 'value') : current;
  const name = isPlainObject(current) ? ownValue(current, 'cachedResultName') : undefined;
  const isExpression = (item: unknown): boolean => typeof item === 'string' && item.startsWith('=');
  const mode = isPlainObject(current) ? ownValue(current, 'mode') : undefined;
  if (
    isExpression(value) ||
    mode === 'expression' ||
    (!isPlainObject(current) && typeof current !== 'string')
  ) {
    return false;
  }
  parameters.workflowId =
    typeVersion === 1
      ? ''
      : {
          __rl: true,
          mode: 'list',
          value: '',
          ...(typeof name === 'string' ? { cachedResultName: name } : {}),
        };
  return true;
}

/** Ist das ein Auslöser (Typ endet auf `Trigger`, Groß-/Kleinschreibung egal, oder ein alter Auslöser)? */
export function isTriggerType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower.endsWith('trigger') || LEGACY_TRIGGERS.has(lower);
}

/**
 * Trennt `--sub <name>` von den festen Argumenten: `count` Argumente, optional gefolgt von
 * `--sub <name>`. `undefined` bei jeder anderen Form (dann gilt die Aufrufhilfe).
 */
export function splitSubArgument(
  args: readonly string[],
  count: number,
): { fixed: string[]; sub: string | undefined } | undefined {
  const fixed = args.slice(0, count);
  if (args.length === count) {
    return { fixed, sub: undefined };
  }
  return args.length === count + 2 && args[count] === '--sub'
    ? { fixed, sub: args[count + 1] }
    : undefined;
}

/** Ein Unter-Workflow hat genau einen Execute Workflow Trigger und sonst keinen Auslöser (U4). */
export function checkSubTriggers(workflow: unknown): Finding[] {
  const nodes = nodesOf(workflow);
  const missing: Finding[] =
    nodes.filter((node) => node.type === EXECUTE_TRIGGER_TYPE).length === 1
      ? []
      : [{ kind: 'inconsistent', path: 'nodes', excerpt: mask(EXECUTE_TRIGGER_TYPE) }];
  const others: Finding[] = nodes
    .filter((node) => node.type !== EXECUTE_TRIGGER_TYPE && isTriggerType(node.type))
    .map((node) => ({
      kind: 'inconsistent',
      path: `nodes[${String(node.index)}]`,
      excerpt: mask(node.type),
    }));
  return [...missing, ...others];
}
