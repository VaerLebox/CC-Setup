import type { FileFinding } from './check-files.js';
import { isPlainObject, ownValue } from './guards.js';
import { collectLinkTargets, resolveRelativeTarget } from './markdown.js';
import { subWorkflowFiles } from './paths.js';
import { mask } from './scan.js';
import {
  checkSubTriggers,
  EXECUTE_WORKFLOW_TYPE,
  TOOL_WORKFLOW_TYPE,
  nodesOf,
  type NodeView,
} from './subworkflow.js';

const CALLER_TYPES: ReadonlySet<string> = new Set([EXECUTE_WORKFLOW_TYPE, TOOL_WORKFLOW_TYPE]);

function inconsistent(out: FileFinding[], file: string, path: string, value: string): void {
  out.push({ file, kind: 'inconsistent', path, excerpt: mask(value) });
}

function workflowName(workflow: unknown): string | undefined {
  const name = isPlainObject(workflow) ? ownValue(workflow, 'name') : undefined;
  return typeof name === 'string' ? name : undefined;
}

/** `cachedResultName` der Auswahl im aufrufenden Knoten (der Name des Unter-Workflows). */
function calledName(node: NodeView): string | undefined {
  const id = ownValue(node.parameters, 'workflowId');
  const name = isPlainObject(id) ? ownValue(id, 'cachedResultName') : undefined;
  return typeof name === 'string' ? name : undefined;
}

/** Erste Zeile ab `from`, die `matches` erfüllt (Zeilennummer ab 0), sonst `-1`. */
function findLine(
  lines: readonly string[],
  from: number,
  matches: (line: string) => boolean,
): number {
  return lines.findIndex((line, index) => index >= from && matches(line));
}

/**
 * Die README nennt der Reihe nach: `sub-<name>.json` importieren, `workflow.json` importieren,
 * den Unter-Workflow im aufrufenden Knoten auswählen (Marcs Bedingung aus PR #124).
 */
function checkImportSteps(
  file: string,
  readme: string,
  name: string,
  callers: readonly NodeView[],
  out: FileFinding[],
): void {
  const subFile = subWorkflowFiles(name).workflow;
  const lines = readme.split(/\r\n|\r|\n/);
  const isImport = (line: string): boolean => /import/i.test(line);
  const steps: ((line: string) => boolean)[] = [
    (line) => isImport(line) && line.includes(subFile),
    (line) => isImport(line) && /(?<![\w-])workflow\.json/.test(line),
    (line) =>
      /\b(?:select|choose|pick)/i.test(line) &&
      (callers.length === 0 || callers.some((node) => line.includes(node.name))),
  ];
  let at = 0;
  for (const [index, matches] of steps.entries()) {
    const found = findLine(lines, at, matches);
    if (found < 0) {
      inconsistent(out, file, `import step ${String(index + 1)}`, subFile);
      return;
    }
    at = found + 1;
  }
}

function checkReadme(
  folder: string,
  name: string,
  readme: string,
  callers: readonly NodeView[],
  out: FileFinding[],
): void {
  const file = `${folder}/README.md`;
  const files = subWorkflowFiles(name);
  const targets = collectLinkTargets(readme, { visibleOnly: true }).map((target) => ({
    image: target.image,
    resolved: resolveRelativeTarget(target.value, file),
  }));
  if (!targets.some((item) => item.image && item.resolved === `${folder}/${files.screenshot}`)) {
    inconsistent(out, file, 'image', files.screenshot);
  }
  if (!targets.some((item) => !item.image && item.resolved === `${folder}/${files.workflow}`)) {
    inconsistent(out, file, 'link', files.workflow);
  }
  checkImportSteps(file, readme, name, callers, out);
}

/**
 * Prüft Haupt- und Unter-Workflows eines Prototyps gegeneinander (ADR 0006, Abschnitt 4):
 * jeder Aufruf nennt per `cachedResultName` einen vorhandenen Unter-Workflow, jeder Unter-Workflow
 * wird aufgerufen und hat genau einen Execute Workflow Trigger, die README bindet Bild und Datei
 * ein und nennt die Import-Schritte in der richtigen Reihenfolge.
 */
export function checkSubWorkflows(
  folder: string,
  parent: unknown,
  subs: ReadonlyMap<string, unknown>,
  readme: string | undefined,
  out: FileFinding[],
): void {
  const callers = nodesOf(parent).filter((node) => CALLER_TYPES.has(node.type));
  const known = new Set([...subs.values()].map(workflowName));
  for (const node of callers) {
    const called = calledName(node);
    if (called === undefined || !known.has(called)) {
      inconsistent(
        out,
        `${folder}/workflow.json`,
        `nodes[${String(node.index)}]`,
        called ?? node.name,
      );
    }
  }
  for (const [name, sub] of subs) {
    const file = `${folder}/${subWorkflowFiles(name).workflow}`;
    const callersOfSub = callers.filter((node) => calledName(node) === workflowName(sub));
    if (callersOfSub.length === 0) {
      inconsistent(out, file, 'name', workflowName(sub) ?? name);
    }
    out.push(...checkSubTriggers(sub).map((item) => ({ ...item, file })));
    if (readme !== undefined) {
      checkReadme(folder, name, readme, callersOfSub, out);
    }
  }
}
