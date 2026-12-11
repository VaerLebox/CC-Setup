import fs from 'node:fs';
import path from 'node:path';
import { checkWorkflow } from './check.js';
import { PortfolioInputError, fail, readSmallRegularFile } from './guards.js';
import { fetchWorkflowRaw, loadConfig } from './n8n-api.js';
import { MAX_SUB_WORKFLOWS, isValidSubName, parseWorkflowMeta } from './parse.js';
import { subWorkflowFiles, workflowFilePath } from './paths.js';
import { sanitizeWorkflow } from './sanitize.js';
import { checkSubTriggers, splitSubArgument } from './subworkflow.js';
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

const MAX_META_BYTES = 64 * 1024;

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

/** Liest und prüft eine vorhandene `meta.json` (kein Link); `undefined`, wenn sie fehlt. */
function readExistingMeta(metaFile: string, slug: string): WorkflowMeta | undefined {
  const text = readSmallRegularFile(metaFile, MAX_META_BYTES, 'meta.json');
  if (text === undefined) {
    return undefined;
  }
  let existing: unknown;
  try {
    existing = JSON.parse(text) as unknown;
  } catch {
    return fail('Existing meta.json is not valid JSON.');
  }
  return parseWorkflowMeta(existing, slug);
}

/** Eine vorhandene `meta.json` bleibt erhalten; nur `requiredCredentials` wird aktualisiert. */
function buildMeta(metaFile: string, slug: string, credentials: string[]): WorkflowMeta {
  const existing = readExistingMeta(metaFile, slug);
  if (existing !== undefined) {
    return { ...existing, requiredCredentials: credentials };
  }
  return parseWorkflowMeta(
    {
      slug,
      requiredCredentials: credentials,
      origin: 'new',
      allowedValues: [],
    },
    slug,
  );
}

/** `meta.json` mit neuem oder aktualisiertem Eintrag für `name`; alle anderen Felder bleiben. */
function withSubWorkflow(meta: WorkflowMeta, name: string, credentials: string[]): WorkflowMeta {
  const others = (meta.subWorkflows ?? []).filter((sub) => sub.name !== name);
  const subWorkflows = [...others, { name, requiredCredentials: credentials }].sort((a, b) =>
    a.name < b.name ? -1 : 1,
  );
  return parseWorkflowMeta({ ...meta, subWorkflows }, meta.slug);
}

/** Schreibt über eine Temp-Datei und `rename`: ein Link am Ziel wird ersetzt, nie verfolgt (S1). */
function writeReplacing(file: string, content: string): void {
  const temp = `${file}.${String(process.pid)}.tmp`;
  try {
    fs.writeFileSync(temp, content, { flag: 'wx' });
    fs.renameSync(temp, file);
  } catch {
    fs.rmSync(temp, { force: true });
    fail('Could not write the workflow files.');
  }
}

/** Ein vorhandenes Ziel darf kein Link sein: ein Schreiben würde ihm folgen (U6). */
function refuseLink(file: string): void {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) {
      fail('Target is a link.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

/** Vorbedingungen für `--sub`, alle vor der ersten Anfrage: Name, Ordner, `meta.json`, Platz. */
function prepareSub(metaFile: string, slug: string, name: string): WorkflowMeta {
  const existing = readExistingMeta(metaFile, slug);
  if (existing === undefined) {
    return fail('Pull the main workflow first: meta.json does not exist.');
  }
  const subs = existing.subWorkflows ?? [];
  if (subs.length >= MAX_SUB_WORKFLOWS && !subs.some((sub) => sub.name === name)) {
    return fail(`At most ${String(MAX_SUB_WORKFLOWS)} sub-workflows are allowed.`);
  }
  return existing;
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
  sub?: string,
): Promise<PullResult> {
  const now = (options.now ?? (() => new Date()))();
  // Pfade und Name zuerst prüfen: ein ungültiger Slug oder Name bricht vor jeder Anfrage ab (U6).
  if (sub !== undefined && !isValidSubName(sub)) {
    return fail('Invalid sub-workflow name.');
  }
  const fileName = sub === undefined ? 'workflow.json' : subWorkflowFiles(sub).workflow;
  const workflowFile = workflowFilePath(options.packageRoot, slug, fileName);
  const metaFile = workflowFilePath(options.packageRoot, slug, 'meta.json');
  const existing = sub === undefined ? undefined : prepareSub(metaFile, slug, sub);
  if (sub !== undefined) {
    refuseLink(workflowFile);
  }
  const config = loadConfig(options.home);
  const text = await fetchWorkflowRaw(config, workflowId, options.fetchImpl);
  const rawFile = storeRaw(
    options.home,
    sub === undefined ? slug : `${slug}--sub-${sub}`,
    text,
    now,
  );

  const sanitized = sanitizeWorkflow(parseRaw(text));
  const meta =
    sub === undefined || existing === undefined
      ? buildMeta(metaFile, slug, sanitized.requiredCredentials)
      : withSubWorkflow(existing, sub, sanitized.requiredCredentials);
  const findings = [
    ...sanitized.findings,
    ...checkWorkflow(sanitized.workflow, meta, fileName),
    ...(sub === undefined ? [] : checkSubTriggers(sanitized.workflow)),
  ];
  if (findings.length > 0) {
    return { findings, rawFile, written: false };
  }
  fs.mkdirSync(path.dirname(workflowFile), { recursive: true });
  writeReplacing(workflowFile, `${JSON.stringify(sanitized.workflow, null, 2)}\n`);
  writeReplacing(metaFile, `${JSON.stringify(meta, null, 2)}\n`);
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
  const parsed = splitSubArgument(args, 2);
  if (parsed === undefined) {
    write('usage: pull <workflowId> <slug> [--sub <name>]');
    return 2;
  }
  const [workflowId = '', slug = ''] = parsed.fixed;
  try {
    const result = await pullWorkflow(workflowId, slug, options, parsed.sub);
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
