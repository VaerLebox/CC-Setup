import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export type StaticResult =
  { status: 200; contentType: string; body: Buffer } | { status: 400 | 404 };

/**
 * Löst einen Anfragepfad (ohne Query) auf eine Datei im festen Ordner `rootDir` auf.
 * Nur reguläre Dateien ohne Symlinks, nur Positivliste von Endungen.
 */
export async function readStaticFile(rootDir: string, rawPath: string): Promise<StaticResult> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return { status: 400 };
  }
  if (decoded.includes('\0') || decoded.includes('\\') || !decoded.startsWith('/')) {
    return { status: 400 };
  }
  if (decoded.endsWith('/')) decoded += 'index.html';

  const contentType = CONTENT_TYPES[path.extname(decoded).toLowerCase()];
  if (contentType === undefined) return { status: 404 };

  try {
    const root = await realpath(rootDir);
    const file = path.resolve(root, `.${decoded}`);
    if (!file.startsWith(root + path.sep)) return { status: 404 };
    const info = await lstat(file);
    // Auch Symlinks in Zwischenordnern ausschließen: der echte Pfad muss dem Pfad entsprechen.
    if (!info.isFile() || (await realpath(file)) !== file) return { status: 404 };
    return { status: 200, contentType, body: await readFile(file) };
  } catch {
    return { status: 404 };
  }
}
