import fs from 'node:fs';
import path from 'node:path';
import { checkWorkflow } from './check.js';
import { PortfolioInputError, fail } from './guards.js';
import { fetchWorkflowRaw, loadConfig } from './n8n-api.js';
import { parseWorkflowMeta } from './parse.js';
import { workflowFilePath } from './paths.js';
import { sanitizeWorkflow } from './sanitize.js';
import type { Finding, WorkflowMeta } from './types.js';

export const RAW_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface PullOptions {
  /** Paketordner mit `workflows/` */
  packageRoot: string;
  /** Home-Verzeichnis für Konfiguration und Rohdateien (in Tests ein Temp-Ordner) */
  home: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Plattform; nur für Tests überschreibbar. */
  platform?: NodeJS.Platform;
}

export interface PullResult {
  /** Befunde (maskiert); bei Befunden wurde nichts ins Repo geschrieben. */
  findings: Finding[];
  /** Pfad der Rohdatei (außerhalb des Repos) */
  rawFile: string;
  written: boolean;
}

/** Löscht Rohdateien (`*.json`), die älter als 30 Tage sind. Gleichzeitig gelöschte Dateien sind kein Fehler. */
export function pruneRawFiles(dir: string, now: Date): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue;
    }
    const file = path.join(dir, entry.name);
    try {
      if (now.getTime() - fs.statSync(file).mtimeMs > RAW_MAX_AGE_MS) {
        fs.unlinkSync(file);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

/** Rohdatei nach `~/.local/share/cc-setup/n8n-raw/` (Ordner `0700`, Datei `0600`). */
function storeRaw(home: string, slug: string, text: string, now: Date): string {
  const dir = path.join(home, '.local', 'share', 'cc-setup', 'n8n-raw');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  pruneRawFiles(dir, now);
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${slug}-${stamp}.json`);
  fs.writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  return file;
}

/** Eine vorhandene `meta.json` bleibt erhalten; nur `requiredCredentials` wird aktualisiert. */
function buildMeta(
  metaFile: string,
  slug: string,
  name: string,
  credentials: string[],
): WorkflowMeta {
  if (fs.existsSync(metaFile)) {
    let existing: unknown;
    try {
      existing = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as unknown;
    } catch {
      return fail('Existing meta.json is not valid JSON.');
    }
    return { ...parseWorkflowMeta(existing, slug), requiredCredentials: credentials };
  }
  return parseWorkflowMeta(
    {
      slug,
      title: name.trim() === '' ? slug : name.slice(0, 120),
      summary: 'Describe what this workflow does in one sentence.',
      problem: 'Describe the problem this workflow solves.',
      solution: 'Describe how this workflow solves it.',
      steps: [],
      setup: [],
      requiredCredentials: credentials,
      origin: 'new',
      allowedValues: [],
    },
    slug,
  );
}

function parseRaw(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return fail('n8n response is not valid JSON.');
  }
}

/**
 * `pull <workflowId> <slug>` (ADR 0004, Abschnitt 5): holt den Workflow, legt die Rohdatei
 * außerhalb des Repos ab, bereinigt und prüft. Nur ohne Befunde werden `workflow.json` und
 * `meta.json` geschrieben.
 */
export async function pullWorkflow(
  workflowId: string,
  slug: string,
  options: PullOptions,
): Promise<PullResult> {
  const now = (options.now ?? (() => new Date()))();
  // Pfade zuerst berechnen: ein ungültiger Slug bricht vor jeder Anfrage ab.
  const workflowFile = workflowFilePath(options.packageRoot, slug, 'workflow.json');
  const metaFile = workflowFilePath(options.packageRoot, slug, 'meta.json');
  const config = loadConfig(options.home);
  const text = await fetchWorkflowRaw(config, workflowId, options.fetchImpl);
  const rawFile = storeRaw(options.home, slug, text, now);

  const sanitized = sanitizeWorkflow(parseRaw(text));
  const meta = buildMeta(metaFile, slug, sanitized.workflow.name, sanitized.requiredCredentials);
  const findings = [...sanitized.findings, ...checkWorkflow(sanitized.workflow, meta)];
  if (findings.length > 0) {
    return { findings, rawFile, written: false };
  }
  fs.mkdirSync(path.dirname(workflowFile), { recursive: true });
  fs.writeFileSync(workflowFile, `${JSON.stringify(sanitized.workflow, null, 2)}\n`);
  fs.writeFileSync(metaFile, `${JSON.stringify(meta, null, 2)}\n`);
  return { findings, rawFile, written: true };
}

/** CLI-Logik: gibt den Exit-Code zurück. Ausgaben enthalten nur maskierte Befunde. */
export async function runPull(
  args: string[],
  options: PullOptions,
  write: (line: string) => void,
): Promise<number> {
  // Dateirechte (0600/0700) gibt es nur unter POSIX; der Befehl läuft daher nur in WSL/Linux.
  if ((options.platform ?? process.platform) === 'win32') {
    write('pull: FAILED this command needs POSIX file permissions; run it in WSL.');
    return 1;
  }
  if (args.length !== 2) {
    write('usage: pull <workflowId> <slug>');
    return 2;
  }
  const [workflowId = '', slug = ''] = args;
  try {
    const result = await pullWorkflow(workflowId, slug, options);
    for (const item of result.findings) {
      write(`FINDING ${item.path === '' ? '(root)' : item.path} ${item.kind} ${item.excerpt}`);
    }
    if (!result.written) {
      write(`pull: FAILED (${String(result.findings.length)} findings, nothing written)`);
      return 1;
    }
    write(`pull: OK workflows/${slug}/ written; raw file kept outside the repo`);
    return 0;
  } catch (error) {
    const reason = error instanceof PortfolioInputError ? error.message : 'unexpected error.';
    write(`pull: FAILED ${reason}`);
    return 1;
  }
}
