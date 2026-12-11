import fs from 'node:fs';
import path from 'node:path';
import { MAX_DOCUMENT_BYTES, checkJsonTexts } from './check.js';
import { PortfolioInputError } from './guards.js';
import { isValidSlug, parsePortfolioManifest, parseWorkflowMeta } from './parse.js';
import { MAX_IMAGE_BYTES } from './png.js';
import { subWorkflowFiles } from './paths.js';
import { mask } from './scan.js';
import { PUBLISHED_WORKFLOW_FILES, checkShowcaseFiles } from './showcase.js';
import type { Finding, PortfolioManifest, WorkflowMeta } from './types.js';

/** Quelldateien des Schaufensters → Pfad im Schaufenster. */
const SHOWCASE_SOURCES: readonly (readonly [string, string])[] = [
  ['showcase/README.md', 'README.md'],
  ['showcase/LICENSE', 'LICENSE'],
];

/** Ein Befund mit der Datei, in der er steht (relativ zum Paket, mit `/`). */
export interface FileFinding extends Finding {
  file: string;
}

export interface CheckReport {
  findings: FileFinding[];
  /** Strukturelle Fehler (fehlende, ungültige oder unerwartete Dateien), ohne Dateiinhalte. */
  errors: string[];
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
 * Liest eine Datei mit Größenlimit; `undefined` und ein Eintrag im Bericht bei Fehlern.
 * `optional`: eine fehlende Datei ist kein Fehler. Die Datei wird genau einmal geöffnet; Prüfung und Lesen laufen über denselben Deskriptor,
 * damit sie zwischen Prüfung und Lesen nicht ausgetauscht werden kann (kein TOCTOU).
 */
function readFile(
  root: string,
  relative: string,
  report: CheckReport,
  { optional = false, maxBytes = MAX_DOCUMENT_BYTES } = {},
): Buffer | undefined {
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
    if (stat.size > maxBytes) {
      report.findings.push({ file: relative, kind: 'too-large', path: '', excerpt: 'file' });
      return undefined;
    }
    return fs.readFileSync(fd);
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

function parseJson(bytes: Buffer | undefined, relative: string, report: CheckReport): unknown {
  if (bytes === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(bytes.toString('utf8')) as unknown;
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
    report.errors.push(message.startsWith(`${relative}: `) ? message : `${relative}: ${message}`);
    return undefined;
  }
}

function checkManifest(root: string, report: CheckReport): PortfolioManifest | undefined {
  const file = 'portfolio.json';
  const json = parseJson(readFile(root, file, report), file, report);
  if (json === undefined) {
    return undefined;
  }
  const manifest = parseWith(() => parsePortfolioManifest(json), file, report);
  if (manifest !== undefined) {
    addFindings(report, file, checkJsonTexts(manifest));
  }
  return manifest;
}

/** `allowedValues[n].value` enthält den freigegebenen Wert selbst und wird nicht gescannt. */
function allowedValuePaths(meta: WorkflowMeta): Set<string> {
  return new Set(meta.allowedValues.map((_, index) => `allowedValues[${String(index)}].value`));
}

function missingFile(report: CheckReport, file: string): void {
  report.findings.push({ file, kind: 'missing-file', path: '', excerpt: mask(file) });
}

function unexpectedEntries(
  report: CheckReport,
  root: string,
  folder: string,
  expected: readonly string[],
): void {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(root, ...folder.split('/')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return; // Ordner fehlt: die fehlenden Dateien werden einzeln gemeldet.
    }
    report.errors.push(`${folder}: could not be read.`);
    return;
  }
  for (const name of names.filter((item) => !expected.includes(item))) {
    report.findings.push({ file: folder, kind: 'unexpected-file', path: '', excerpt: mask(name) });
  }
}

/** Quelle des Schaufensters: Dateien aus `showcase/` und `CHANGELOG.md`. */
function loadShowcaseRoot(root: string, report: CheckReport, files: Map<string, Buffer>): void {
  if (isLinkedFolder(root, 'showcase', report)) {
    return;
  }
  unexpectedEntries(
    report,
    root,
    'showcase',
    SHOWCASE_SOURCES.map(([source]) => path.basename(source)),
  );
  for (const [source, target] of SHOWCASE_SOURCES) {
    const bytes = readFile(root, source, report, { optional: true });
    if (bytes !== undefined) {
      files.set(target, bytes);
    } else if (!reportMentions(report, source)) {
      missingFile(report, source);
    }
  }
  const changelog = readFile(root, 'CHANGELOG.md', report, { optional: true });
  if (changelog !== undefined) {
    files.set('CHANGELOG.md', changelog);
  }
}

/** Wurde die Datei schon als zu groß oder nicht lesbar gemeldet (dann nicht zusätzlich "fehlt")? */
function reportMentions(report: CheckReport, file: string): boolean {
  return (
    report.errors.some((error) => error.startsWith(`${file}:`)) ||
    report.findings.some((item) => item.file === file)
  );
}

function loadWorkflowFolder(
  root: string,
  slug: string,
  report: CheckReport,
  files: Map<string, Buffer>,
  metas: Map<string, WorkflowMeta>,
): void {
  const folder = `workflows/${slug}`;
  // Zuerst `meta.json`: sie nennt die Unter-Workflows und damit die erwarteten Dateien (ADR 0006).
  const metaFile = `${folder}/meta.json`;
  const metaBytes = readFile(root, metaFile, report, { optional: true });
  const metaJson = metaBytes === undefined ? undefined : parseJson(metaBytes, metaFile, report);
  const meta =
    metaJson === undefined
      ? undefined
      : parseWith(() => parseWorkflowMeta(metaJson, slug), metaFile, report);
  const subFiles = (meta?.subWorkflows ?? []).flatMap((sub) => {
    const names = subWorkflowFiles(sub.name);
    return [names.workflow, names.screenshot];
  });
  const published = [...PUBLISHED_WORKFLOW_FILES, ...subFiles];
  unexpectedEntries(report, root, folder, [...published, 'meta.json']);
  for (const name of published) {
    const relative = `${folder}/${name}`;
    const bytes = readFile(root, relative, report, {
      optional: true,
      maxBytes: name.endsWith('.png') ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES,
    });
    if (bytes !== undefined) {
      files.set(relative, bytes);
    } else if (!reportMentions(report, relative)) {
      missingFile(report, relative);
    }
  }
  if (metaBytes === undefined && !reportMentions(report, metaFile)) {
    missingFile(report, metaFile);
  }
  if (meta !== undefined) {
    addFindings(report, metaFile, checkJsonTexts(meta, allowedValuePaths(meta)));
    metas.set(slug, meta);
  }
}

/** Ist `name` unter `root` ein verlinkter Ordner? Dann ein Fehler: er könnte aus dem Paket zeigen. */
function isLinkedFolder(root: string, name: string, report: CheckReport): boolean {
  try {
    if (fs.lstatSync(path.join(root, name)).isSymbolicLink()) {
      report.errors.push(`${name}: is not a regular folder.`);
      return true;
    }
  } catch {
    return false; // fehlt: das meldet der jeweilige Aufrufer
  }
  return false;
}

function listWorkflowFolders(root: string, report: CheckReport): string[] {
  const dir = path.join(root, 'workflows');
  if (isLinkedFolder(root, 'workflows', report) || !fs.existsSync(dir)) {
    return [];
  }
  const slugs: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && isValidSlug(entry.name)) {
      slugs.push(entry.name);
    } else {
      report.findings.push({
        file: 'workflows',
        kind: 'unexpected-file',
        path: '',
        excerpt: mask(entry.name),
      });
    }
  }
  return slugs.sort();
}

/** Alles, was die Prüfung gelesen hat; `build` schreibt genau diese Dateien (kein zweites Lesen). */
export interface LoadedPortfolio {
  report: CheckReport;
  manifest: PortfolioManifest | undefined;
  metas: Map<string, WorkflowMeta>;
  /** Veröffentlichte Dateien: Pfad im Schaufenster → Inhalt */
  files: Map<string, Buffer>;
}

/** Dateien aus `showcase/` heißen in den Befunden wie in der Quelle. */
function sourceName(name: string): string {
  const source = SHOWCASE_SOURCES.find(([, target]) => target === name);
  return source === undefined ? name : source[0];
}

/**
 * Liest das ganze Paket und prüft es (ADR 0005, Abschnitt 2): `portfolio.json`, `showcase/`,
 * `CHANGELOG.md` und jeden Ordner `workflows/<slug>/` (genau `workflow.json`, `meta.json`,
 * `README.md`, `screenshot.png`). Ein fehlender oder leerer Ordner `workflows/` ist in Ordnung.
 * Liest nur, schreibt nie.
 */
export function loadPortfolio(root: string): LoadedPortfolio {
  const report: CheckReport = { findings: [], errors: [] };
  const files = new Map<string, Buffer>();
  const metas = new Map<string, WorkflowMeta>();
  const manifest = checkManifest(root, report);
  loadShowcaseRoot(root, report, files);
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
    loadWorkflowFolder(root, slug, report, files, metas);
  }
  const showcaseFindings = checkShowcaseFiles(files, manifest, metas, report.errors);
  report.findings.push(
    ...showcaseFindings.map((item) => ({ ...item, file: sourceName(item.file) })),
  );
  return { report, manifest, metas, files };
}

/** Prüft das ganze Paket und liefert nur den Bericht. */
export function checkPortfolio(root: string): CheckReport {
  return loadPortfolio(root).report;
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
