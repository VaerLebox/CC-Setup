import fs from 'node:fs';
import path from 'node:path';
import { PortfolioInputError, fail } from './guards.js';
import { workflowFilePath } from './paths.js';
import { MAX_IMAGE_BYTES, checkPng, readPngInfo, stripPngMetadata } from './png.js';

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
    if (stat.size > MAX_IMAGE_BYTES) {
      return fail('Source is larger than 2 MB.');
    }
    return fs.readFileSync(fd);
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

/**
 * Übernimmt ein Bild (ADR 0005, Abschnitt 3): prüft die Quelle, entfernt alle Metadaten, prüft das
 * Ergebnis und schreibt nur `workflows/<slug>/screenshot.png` (über eine Temp-Datei; ersetzt auch einen Link).
 */
export function importScreenshot(
  packageRoot: string,
  slug: string,
  source: string,
): ScreenshotResult {
  const target = workflowFilePath(packageRoot, slug, 'screenshot.png');
  requireSlugFolder(path.dirname(target));
  const input = readSource(source);
  const original = readPngInfo(input);
  const stripped = stripPngMetadata(input);
  if (checkPng(stripped, '').length > 0) {
    return fail('Image violates the size limits (width 1200-3840 px, height up to 2400 px).');
  }
  const temp = `${target}.tmp`;
  try {
    fs.writeFileSync(temp, stripped);
    fs.renameSync(temp, target);
  } catch {
    fs.rmSync(temp, { force: true });
    return fail('Could not write the screenshot.');
  }
  const info = readPngInfo(stripped);
  const kept = new Set(info.chunks);
  const removed = [...new Set(original.chunks.filter((type) => !kept.has(type)))];
  return { width: info.width, height: info.height, bytes: stripped.length, removed };
}

/** CLI-Logik: gibt den Exit-Code zurück. Meldungen enthalten nie Pfade außer dem übergebenen Argument. */
export function runScreenshot(
  args: string[],
  packageRoot: string,
  write: (line: string) => void,
): number {
  if (args.length !== 2) {
    write('usage: screenshot <slug> <source.png>');
    return 2;
  }
  const [slug = '', source = ''] = args;
  try {
    const result = importScreenshot(packageRoot, slug, source);
    write(
      `size: ${String(result.width)}x${String(result.height)} px, ${String(result.bytes)} bytes`,
    );
    write(`removed chunks: ${result.removed.length === 0 ? 'none' : result.removed.join(', ')}`);
    write(`screenshot: OK workflows/${slug}/screenshot.png written`);
    return 0;
  } catch (error) {
    const reason = error instanceof PortfolioInputError ? error.message : 'unexpected error.';
    write(`screenshot: FAILED ${reason}`);
    return 1;
  }
}
