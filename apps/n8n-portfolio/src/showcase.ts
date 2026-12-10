import { checkPlainText, checkWorkflow } from './check.js';
import {
  checkMarkdown,
  collectLinkTargets,
  findWorkshopReferences,
  isAbsoluteTarget,
  resolveRelativeTarget,
} from './markdown.js';
import { mask } from './scan.js';
import type { FileFinding } from './check-files.js';
import type { Finding, PortfolioManifest, WorkflowMeta } from './types.js';

/** Dateien eines Prototyps im Schaufenster (`workflows/<slug>/…`). */
export const PUBLISHED_WORKFLOW_FILES = ['workflow.json', 'README.md', 'screenshot.png'] as const;
/** Dateien auf oberster Ebene des Schaufensters. */
export const PUBLISHED_ROOT_FILES = ['README.md', 'LICENSE', 'CHANGELOG.md'] as const;

const WORKFLOW_FILE = /^workflows\/([^/]+)\/(workflow\.json|README\.md|screenshot\.png)$/;
const CREDENTIALS_HEADING = /^(#{1,6})[ \t]+required credentials[ \t]*#*[ \t]*$/i;
const HEADING = /^(#{1,6})[ \t]+\S/;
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

/** `workflow.json`: Trennungsprüfung auf dem Rohtext, alle weiteren Regeln auf den geparsten Strings. */
function checkWorkflowFile(
  name: string,
  text: string,
  meta: WorkflowMeta | undefined,
  out: FileFinding[],
  errors: string[],
): void {
  add(out, name, findWorkshopReferences(text));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    errors.push(`${name}: is not valid JSON.`);
    return;
  }
  if (meta !== undefined) {
    add(out, name, checkWorkflow(parsed, meta));
  }
}

/** Abschnitt unter der Überschrift `Required credentials` (bis zur nächsten gleich hohen). */
function credentialsSection(text: string): string | undefined {
  const lines = text.split(/\r\n|\r|\n/);
  const startIndex = lines.findIndex((line) => CREDENTIALS_HEADING.test(line));
  if (startIndex < 0) {
    return undefined;
  }
  const level = (CREDENTIALS_HEADING.exec(lines[startIndex] ?? '')?.[1] ?? '#').length;
  const rest = lines.slice(startIndex + 1);
  const end = rest.findIndex((line) => (HEADING.exec(line)?.[1] ?? '######1').length <= level);
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

function checkPrototypeReadme(
  file: string,
  text: string,
  meta: WorkflowMeta,
  out: FileFinding[],
): void {
  if (meta.requiredCredentials.length === 0) {
    return;
  }
  const section = credentialsSection(text);
  if (section === undefined) {
    inconsistent(out, file, 'Required credentials');
    return;
  }
  for (const credential of meta.requiredCredentials) {
    if (!section.includes(credential)) {
      inconsistent(out, file, credential);
    }
  }
}

function checkRootReadme(text: string, manifest: PortfolioManifest, out: FileFinding[]): void {
  const file = 'README.md';
  const linked = new Set<string>();
  for (const target of collectLinkTargets(text)) {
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
  const mentioned = new Set([...text.matchAll(WORKFLOW_MENTION)].map((match) => match[1] ?? ''));
  for (const slug of mentioned) {
    if (!manifest.workflows.includes(slug)) {
      inconsistent(out, file, slug);
    }
  }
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
    if (name === 'LICENSE') {
      const text = toText(bytes);
      add(out, name, [...checkPlainText(text), ...findWorkshopReferences(text)]);
    } else if (kind === 'workflow.json') {
      checkWorkflowFile(name, toText(bytes), meta, out, errors);
    } else if (kind === 'screenshot.png') {
      continue; // Bildprüfung: siehe #78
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
  return out;
}

function isRootFile(name: string): boolean {
  return (PUBLISHED_ROOT_FILES as readonly string[]).includes(name);
}
