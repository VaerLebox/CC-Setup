import fs from 'node:fs';
import path from 'node:path';
import { PortfolioInputError, fail, readSmallRegularFile } from './guards.js';
import { isValidSubName, parseWorkflowMeta } from './parse.js';
import { subWorkflowFiles, workflowFilePath } from './paths.js';
import { splitSubArgument } from './subworkflow.js';
import type { WorkflowMeta } from './types.js';
import { MAX_IMAGE_BYTES, checkPng, readPngInfo, safeType, stripPngMetadata } from './png.js';

/** `meta.json` ist klein; größere Dateien werden nicht gelesen. */
const MAX_META_BYTES = 64 * 1024;

export interface ScreenshotResult {
  width: number;
  height: number;
  /** Größe der geschriebenen Datei in Bytes */
  bytes: number;
  /** Entfernte Chunk-Typen (ohne Wiederholungen) */
  removed: string[];
}

/** Liest die Quelle: nur eine normale Datei (kein Link), höchstens 2 MB. Ein Deskriptor für Prüfung und Lesen. */
function readSource(source: string): Buffer {
  let fd: number | undefined;
  try {
    const noFollow = (fs.constants.O_NOFOLLOW as number | undefined) ?? 0;
    const nonBlock = (fs.constants.O_NONBLOCK as number | undefined) ?? 0;
    fd = fs.openSync(source, fs.constants.O_RDONLY | nonBlock | noFollow);
    const stat = fs.fstatSync(fd);
    const link = fs.lstatSync(source);
    if (!stat.isFile() || link.isSymbolicLink() || stat.ino !== link.ino || stat.dev !== link.dev) {
      return fail('Source is not a regular file.');
    }
    const buffer = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const count = fs.readSync(fd, buffer, total, buffer.length - total, null);
      if (count === 0) {
        break;
      }
      total += count;
    }
    if (total > MAX_IMAGE_BYTES) {
      return fail('Source is larger than 2 MB.');
    }
    return buffer.subarray(0, total);
  } catch (error) {
    if (error instanceof PortfolioInputError) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException).code;
    return fail(code === 'ELOOP' ? 'Source is not a regular file.' : 'Source could not be read.');
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

/** Schreibt neu und ohne Links zu folgen: ein vorhandener Link an dieser Stelle wird zuerst entfernt. */
function writeTemp(temp: string, bytes: Uint8Array): void {
  fs.rmSync(temp, { force: true });
  const noFollow = (fs.constants.O_NOFOLLOW as number | undefined) ?? 0;
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow;
  const fd = fs.openSync(temp, flags, 0o644);
  try {
    fs.writeFileSync(fd, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

function requireSlugFolder(folder: string): void {
  try {
    const stat = fs.lstatSync(folder);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      return;
    }
  } catch {
    // Fehlt oder nicht lesbar: gleiche Meldung wie bei einem falschen Typ.
  }
  fail('Workflow folder does not exist.');
}

/** Das Ziel eines Unter-Workflow-Bilds darf kein Link sein; `name` muss in `meta.subWorkflows` stehen (U6). */
function requireSubEntry(folder: string, slug: string, name: string, target: string): void {
  const metaFile = path.join(folder, 'meta.json');
  const text = readSmallRegularFile(metaFile, MAX_META_BYTES, 'meta.json');
  if (text === undefined) {
    return fail('meta.json could not be read.');
  }
  let meta: WorkflowMeta;
  try {
    meta = parseWorkflowMeta(JSON.parse(text), slug);
  } catch (error) {
    if (error instanceof PortfolioInputError) {
      throw error;
    }
    return fail('meta.json could not be read.');
  }
  if (!(meta.subWorkflows ?? []).some((sub) => sub.name === name)) {
    return fail('Sub-workflow is not listed in meta.json; run pull --sub first.');
  }
  try {
    if (fs.lstatSync(target).isSymbolicLink()) {
      fail('Target is a link.');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * Übernimmt ein Bild (ADR 0005, Abschnitt 3): prüft die Quelle, entfernt alle Metadaten, prüft das
 * Ergebnis und schreibt nur `workflows/<slug>/screenshot.png` (über eine Temp-Datei; ersetzt auch einen Link).
 */
export function importScreenshot(
  packageRoot: string,
  slug: string,
  source: string,
  sub?: string,
): ScreenshotResult {
  if (sub !== undefined && !isValidSubName(sub)) {
    return fail('Invalid sub-workflow name.');
  }
  const fileName = sub === undefined ? 'screenshot.png' : subWorkflowFiles(sub).screenshot;
  const target = workflowFilePath(packageRoot, slug, fileName);
  requireSlugFolder(path.dirname(target));
  if (sub !== undefined) {
    requireSubEntry(path.dirname(target), slug, sub, target);
  }
  const input = readSource(source);
  const original = readPngInfo(input);
  const stripped = stripPngMetadata(input);
  const violations = checkPng(stripped, '').map((finding) => finding.excerpt.split(' ')[0]);
  if (violations.length > 0) {
    return fail(
      `Image violates the limits (${[...new Set(violations)].join(', ')}; width 1200-3840 px, height up to 2400 px, file up to 2 MB).`,
    );
  }
  const temp = `${target}.tmp`;
  try {
    writeTemp(temp, stripped);
    fs.renameSync(temp, target);
  } catch {
    fs.rmSync(temp, { force: true });
    return fail('Could not write the screenshot.');
  }
  const info = readPngInfo(stripped);
  const kept = new Set(info.chunks);
  const removed = [
    ...new Set(original.chunks.filter((type) => !kept.has(type)).map((type) => safeType(type))),
  ];
  return { width: info.width, height: info.height, bytes: stripped.length, removed };
}

/** CLI-Logik: gibt den Exit-Code zurück. Meldungen enthalten nie Pfade außer dem übergebenen Argument. */
export function runScreenshot(
  args: string[],
  packageRoot: string,
  write: (line: string) => void,
): number {
  const parsed = splitSubArgument(args, 2);
  if (parsed === undefined) {
    write('usage: screenshot <slug> <source.png> [--sub <name>]');
    return 2;
  }
  const [slug = '', source = ''] = parsed.fixed;
  try {
    const result = importScreenshot(packageRoot, slug, source, parsed.sub);
    write(
      `size: ${String(result.width)}x${String(result.height)} px, ${String(result.bytes)} bytes`,
    );
    write(`removed chunks: ${result.removed.length === 0 ? 'none' : result.removed.join(', ')}`);
    write(
      `screenshot: OK workflows/${slug}/${parsed.sub === undefined ? 'screenshot.png' : subWorkflowFiles(parsed.sub).screenshot} written`,
    );
    return 0;
  } catch (error) {
    const reason = error instanceof PortfolioInputError ? error.message : 'unexpected error.';
    write(`screenshot: FAILED ${reason}`);
    return 1;
  }
}
