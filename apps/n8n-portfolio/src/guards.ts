import fs from 'node:fs';

/** Fehler für ungültige Eingaben. Die Meldung enthält nie Werte aus der Eingabe. */
export class PortfolioInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PortfolioInputError';
  }
}

export function fail(message: string): never {
  throw new PortfolioInputError(message);
}

/**
 * Liest eine kleine Textdatei über einen einzigen Deskriptor (Prüfung und Lesen betreffen dieselbe
 * Datei, kein Check-dann-Lesen). Links (O_NOFOLLOW) und Sonderdateien: `fail`; fehlt sie: `undefined`.
 */
export function readSmallRegularFile(
  file: string,
  maxBytes: number,
  label: string,
): string | undefined {
  const noFollow = (fs.constants.O_NOFOLLOW as number | undefined) ?? 0;
  const nonBlock = (fs.constants.O_NONBLOCK as number | undefined) ?? 0;
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow | nonBlock);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) {
      return fail(`${label} is not a regular file.`);
    }
    // Begrenzt lesen: die Datei kann nach fstat noch wachsen.
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) {
        break;
      }
      length += count;
    }
    if (length > maxBytes) {
      return fail(`${label} is not a regular file.`);
    }
    return buffer.toString('utf8', 0, length);
  } catch (error) {
    if (error instanceof PortfolioInputError) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return undefined;
    }
    return fail(
      code === 'ELOOP' ? `${label} is not a regular file.` : `${label} could not be read.`,
    );
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

export type JsonObject = Record<string, unknown>;

/** Schlüssel, die nie übernommen werden (Prototype Pollution). */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

export function isPlainObject(value: unknown): value is JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Liest nur eigene Eigenschaften (nie über die Prototypenkette). */
export function ownValue(value: JsonObject, key: string): unknown {
  return Object.hasOwn(value, key) ? value[key] : undefined;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Prüft die Verschachtelungstiefe ohne Rekursion (kein Stack-Überlauf, auch bei Zyklen).
 * Gibt `true` zurück, wenn `maxDepth` überschritten wird.
 */
export function exceedsDepth(root: unknown, maxDepth: number): boolean {
  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 1 }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, depth } = item;
    if (typeof value !== 'object' || value === null) {
      continue;
    }
    if (depth > maxDepth) {
      return true;
    }
    const children: unknown[] = Array.isArray(value)
      ? (value as unknown[])
      : Object.values(value as JsonObject);
    for (const child of children) {
      stack.push({ value: child, depth: depth + 1 });
    }
  }
  return false;
}
