import fs from 'node:fs';
import path from 'node:path';
import { MAX_DOCUMENT_BYTES, checkJsonTexts, checkPlainText, checkWorkflow } from './check.js';
import { PortfolioInputError } from './guards.js';
import { isValidSlug, parsePortfolioManifest, parseWorkflowMeta } from './parse.js';
import { mask } from './scan.js';
import type { Finding, PortfolioManifest, WorkflowMeta } from './types.js';

/** Ein Befund mit der Datei, in der er steht (relativ zum Paket, mit `/`). */
export interface FileFinding extends Finding {
  file: string;
}

export interface CheckReport {
  findings: FileFinding[];
  /** Strukturelle Fehler (fehlende, ungültige oder unerwartete Dateien), ohne Dateiinhalte. */
  errors: string[];
}

const WORKFLOW_FILES = ['workflow.json', 'meta.json'];

/** Ordnernamen stammen von außen: nur gültige Slugs werden unverändert ausgegeben. */
function displayName(name: string): string {
  return isValidSlug(name) ? name : mask(name);
}

/** Gibt es den Pfad selbst (auch als hängender Symlink)? `lstat` folgt keinem Link. */
function existsAsLink(file: string): boolean {
  try {
    fs.lstatSync(file);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/**
 * Liest eine Textdatei mit Größenlimit; `undefined` und ein Eintrag im Bericht bei Fehlern.
 * `optional`: eine fehlende Datei ist kein Fehler. Die Datei wird genau einmal geöffnet; Prüfung und Lesen laufen über denselben Deskriptor,
 * damit sie zwischen Prüfung und Lesen nicht ausgetauscht werden kann (kein TOCTOU).
 */
function readText(
  root: string,
  relative: string,
  report: CheckReport,
  { optional = false } = {},
): string | undefined {
  const file = path.join(root, ...relative.split('/'));
  let fd: number | undefined;
  try {
    // Unter Windows fehlt O_NOFOLLOW (zur Laufzeit undefined); dort greift der lstat-Vergleich.
    const noFollow = (fs.constants.O_NOFOLLOW as number | undefined) ?? 0;
    const nonBlock = (fs.constants.O_NONBLOCK as number | undefined) ?? 0;
    // O_NONBLOCK: ein FIFO darf das Öffnen nicht ewig blockieren; fstat lehnt ihn danach ab.
    fd = fs.openSync(file, fs.constants.O_RDONLY | nonBlock | noFollow);
    const stat = fs.fstatSync(fd);
    const link = fs.lstatSync(file);
    if (!stat.isFile() || link.isSymbolicLink() || stat.ino !== link.ino || stat.dev !== link.dev) {
      report.errors.push(`${relative}: is not a regular file.`);
      return undefined;
    }
    if (stat.size > MAX_DOCUMENT_BYTES) {
      report.findings.push({ file: relative, kind: 'too-large', path: '', excerpt: 'file' });
      return undefined;
    }
    return fs.readFileSync(fd, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (optional && code === 'ENOENT' && !existsAsLink(file)) {
      return undefined; // Nicht vorhanden und nicht verlangt.
    }
    // ENOENT trotz vorhandenem Link: hängender Symlink (Windows ohne O_NOFOLLOW), nicht überspringen.
    const notFile = code === 'ELOOP' || (code === 'ENOENT' && existsAsLink(file));
    report.errors.push(`${relative}: ${notFile ? 'is not a regular file' : 'could not be read'}.`);
    return undefined;
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

function parseJson(text: string | undefined, relative: string, report: CheckReport): unknown {
  if (text === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    report.errors.push(`${relative}: is not valid JSON.`);
    return undefined;
  }
}

function addFindings(report: CheckReport, file: string, findings: Finding[]): void {
  report.findings.push(...findings.map((item) => ({ ...item, file })));
}

/** Führt einen Parser aus und meldet dessen (wertfreie) Fehlermeldung als Fehler. */
function parseWith<T>(parse: () => T, relative: string, report: CheckReport): T | undefined {
  try {
    return parse();
  } catch (error) {
    const message =
      error instanceof PortfolioInputError ? error.message : 'could not be validated.';
    report.errors.push(`${relative}: ${message}`);
    return undefined;
  }
}

function checkManifest(root: string, report: CheckReport): PortfolioManifest | undefined {
  const file = 'portfolio.json';
  const json = parseJson(readText(root, file, report), file, report);
  if (json === undefined) {
    return undefined;
  }
  const manifest = parseWith(() => parsePortfolioManifest(json), file, report);
  if (manifest !== undefined) {
    addFindings(report, file, checkJsonTexts(manifest));
  }
  return manifest;
}

function checkChangelog(root: string, report: CheckReport): void {
  const file = 'CHANGELOG.md';
  const text = readText(root, file, report, { optional: true });
  if (text !== undefined) {
    addFindings(report, file, checkPlainText(text));
  }
}

/** `allowedValues[n].value` enthält den freigegebenen Wert selbst und wird nicht gescannt. */
function allowedValuePaths(meta: WorkflowMeta): Set<string> {
  return new Set(meta.allowedValues.map((_, index) => `allowedValues[${String(index)}].value`));
}

function checkWorkflowFolder(root: string, slug: string, report: CheckReport): void {
  const folder = `workflows/${slug}`;
  const present = fs.readdirSync(path.join(root, folder));
  for (const name of present) {
    if (!WORKFLOW_FILES.includes(name)) {
      report.errors.push(`${folder}: contains an unexpected entry (${displayName(name)}).`);
    }
  }
  const metaFile = `${folder}/meta.json`;
  const workflowFile = `${folder}/workflow.json`;
  const metaJson = parseJson(readText(root, metaFile, report), metaFile, report);
  const workflowJson = parseJson(readText(root, workflowFile, report), workflowFile, report);
  const meta =
    metaJson === undefined
      ? undefined
      : parseWith(() => parseWorkflowMeta(metaJson, slug), metaFile, report);
  if (meta === undefined) {
    return;
  }
  addFindings(report, metaFile, checkJsonTexts(meta, allowedValuePaths(meta)));
  if (workflowJson !== undefined) {
    addFindings(report, workflowFile, checkWorkflow(workflowJson, meta));
  }
}

function listWorkflowFolders(root: string, report: CheckReport): string[] {
  const dir = path.join(root, 'workflows');
  if (!fs.existsSync(dir)) {
    return [];
  }
  const slugs: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && isValidSlug(entry.name)) {
      slugs.push(entry.name);
    } else {
      report.errors.push(`workflows: unexpected entry (${displayName(entry.name)}).`);
    }
  }
  return slugs.sort();
}

/**
 * Prüft das ganze Paket (ADR 0004, Abschnitt 5): `portfolio.json`, `CHANGELOG.md` und jeden
 * Ordner `workflows/<slug>/` mit `workflow.json` und `meta.json`. Ein fehlender oder leerer
 * Ordner `workflows/` ist in Ordnung. Liest nur, schreibt nie.
 */
export function checkPortfolio(root: string): CheckReport {
  const report: CheckReport = { findings: [], errors: [] };
  const manifest = checkManifest(root, report);
  checkChangelog(root, report);
  const folders = listWorkflowFolders(root, report);
  if (manifest !== undefined) {
    for (const slug of manifest.workflows.filter((item) => !folders.includes(item))) {
      report.errors.push(`portfolio.json: workflow folder "${slug}" does not exist.`);
    }
    for (const slug of folders.filter((item) => !manifest.workflows.includes(item))) {
      report.errors.push(`workflows/${slug}: is not listed in portfolio.json.`);
    }
  }
  for (const slug of folders) {
    checkWorkflowFolder(root, slug, report);
  }
  return report;
}

/** Zeilen für die Ausgabe: nur maskierte Auszüge und Pfade, nie Originalwerte. */
export function formatReport(report: CheckReport): string[] {
  const lines = [
    ...report.errors.map((error) => `ERROR ${error}`),
    ...report.findings.map(
      (item) =>
        `FINDING ${item.file} ${item.path === '' ? '(root)' : item.path} ${item.kind} ${item.excerpt}`,
    ),
  ];
  const total = report.errors.length + report.findings.length;
  lines.push(total === 0 ? 'check: OK' : `check: FAILED (${String(total)} problems)`);
  return lines;
}

/** Führt die Prüfung aus und gibt den Exit-Code zurück (1 bei Befunden oder Fehlern). */
export function runCheck(root: string, write: (line: string) => void): number {
  const report = checkPortfolio(root);
  formatReport(report).forEach(write);
  return report.errors.length + report.findings.length === 0 ? 0 : 1;
}
