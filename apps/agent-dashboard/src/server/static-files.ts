import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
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

// Windows: Streams (":"), Wildcards und Gerätenamen dürfen nie als Dateiname durchgehen.
const FORBIDDEN_CHARS = /[:*?"<>|]/;
const RESERVED_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

function isUnsafeSegment(segment: string): boolean {
  if (segment === '.' || segment === '..') return false;
  return RESERVED_DEVICE.test(segment) || segment.endsWith('.') || segment.endsWith(' ');
}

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
  if (FORBIDDEN_CHARS.test(decoded) || decoded.split('/').some(isUnsafeSegment)) {
    return { status: 400 };
  }
  if (decoded.endsWith('/')) decoded += 'index.html';

  const contentType = CONTENT_TYPES[path.extname(decoded).toLowerCase()];
  if (contentType === undefined) return { status: 404 };

  let handle;
  try {
    const root = await realpath(rootDir);
    const file = path.resolve(root, `.${decoded}`);
    if (!file.startsWith(root + path.sep)) return { status: 404 };
    // Datei einmal öffnen und über dasselbe Handle prüfen und lesen (kein TOCTOU).
    // O_NONBLOCK verhindert, dass das Öffnen einer FIFO blockiert.
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
    // Auch Symlinks in Zwischenordnern ausschließen: der echte Pfad muss dem Pfad entsprechen.
    if ((await realpath(file)) !== file || !(await handle.stat()).isFile()) {
      return { status: 404 };
    }
    return { status: 200, contentType, body: await handle.readFile() };
  } catch {
    return { status: 404 };
  } finally {
    await handle?.close();
  }
}
