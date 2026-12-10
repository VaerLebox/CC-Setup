import { crc32 } from 'node:zlib';
import { PortfolioInputError, fail } from './guards.js';
import type { Finding, PngInfo } from './types.js';

/** Größtes erlaubtes Bild (ADR 0005, Abschnitt 3): 2 MB. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MIN_IMAGE_WIDTH = 1200;
export const MAX_IMAGE_WIDTH = 3840;
export const MAX_IMAGE_HEIGHT = 2400;

/** Erlaubte Chunks (ADR 0005, Abschnitt 3). Alles andere wird entfernt bzw. gemeldet. */
export const ALLOWED_PNG_CHUNKS: readonly string[] = [
  'IHDR',
  'PLTE',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'pHYs',
  'IDAT',
  'IEND',
];

const SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
/** Länge (4) + Typ (4) + Prüfsumme (4) */
const CHUNK_OVERHEAD = 12;
const IHDR_LENGTH = 13;

interface RawChunk {
  type: string;
  /** Ganzer Chunk inklusive Länge, Typ und Prüfsumme */
  raw: Buffer;
  data: Buffer;
}

/** Zerlegt eine PNG streng; wirft `PortfolioInputError` (ohne Dateiinhalte) bei jedem Formatfehler. */
function parseChunks(bytes: Uint8Array): RawChunk[] {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.length < SIGNATURE.length || !buffer.subarray(0, SIGNATURE.length).equals(SIGNATURE)) {
    return fail('Not a PNG file (signature mismatch).');
  }
  const chunks: RawChunk[] = [];
  let offset = SIGNATURE.length;
  while (offset < buffer.length) {
    if (chunks.at(-1)?.type === 'IEND') {
      return fail('PNG has data after IEND.');
    }
    if (offset + CHUNK_OVERHEAD > buffer.length) {
      return fail('PNG is truncated.');
    }
    const length = buffer.readUInt32BE(offset);
    const end = offset + CHUNK_OVERHEAD + length;
    if (end > buffer.length) {
      return fail('PNG is truncated.');
    }
    const typeBytes = buffer.subarray(offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (crc32(buffer.subarray(offset + 4, offset + 8 + length)) !== buffer.readUInt32BE(end - 4)) {
      return fail('PNG has a chunk with a bad checksum.');
    }
    chunks.push({ type: typeBytes.toString('latin1'), raw: buffer.subarray(offset, end), data });
    offset = end;
  }
  validateStructure(chunks);
  return chunks;
}

function validateStructure(chunks: readonly RawChunk[]): void {
  const first = chunks[0];
  if (first?.type !== 'IHDR' || first.data.length !== IHDR_LENGTH) {
    return fail('PNG has no valid IHDR chunk first.');
  }
  if (chunks.filter((chunk) => chunk.type === 'IHDR').length !== 1) {
    return fail('PNG has more than one IHDR chunk.');
  }
  if (!chunks.some((chunk) => chunk.type === 'IDAT')) {
    return fail('PNG has no IDAT chunk.');
  }
  if (chunks.at(-1)?.type !== 'IEND') {
    return fail('PNG has no IEND chunk at the end.');
  }
  const idatIndexes = chunks.flatMap((chunk, index) => (chunk.type === 'IDAT' ? [index] : []));
  if (idatIndexes.at(-1) !== (idatIndexes[0] ?? 0) + idatIndexes.length - 1) {
    return fail('PNG has IDAT chunks that are not consecutive.');
  }
  for (const chunk of chunks) {
    if (!hasValidLength(chunk)) {
      return fail('PNG has a chunk with an invalid length.');
    }
  }
}

/** Längen der behaltenen Hilfs-Chunks nach PNG-Spezifikation. */
function hasValidLength({ type, data }: RawChunk): boolean {
  const size = data.length;
  switch (type) {
    case 'gAMA':
      return size === 4;
    case 'cHRM':
      return size === 32;
    case 'sRGB':
      return size === 1;
    case 'pHYs':
      return size === 9;
    case 'PLTE':
      return size > 0 && size <= 768 && size % 3 === 0;
    case 'tRNS':
      return size <= 256;
    default:
      return true;
  }
}

/** Liest Breite, Höhe und Chunk-Reihenfolge; wirft bei ungültiger PNG. */
export function readPngInfo(bytes: Uint8Array): PngInfo {
  const chunks = parseChunks(bytes);
  const header = chunks[0]?.data ?? Buffer.alloc(IHDR_LENGTH);
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    chunks: chunks.map((chunk) => chunk.type),
  };
}

/** Behält nur Chunks der Allowlist (Bytes unverändert); wirft bei ungültiger PNG. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  const kept = parseChunks(bytes).filter((chunk) => ALLOWED_PNG_CHUNKS.includes(chunk.type));
  return Buffer.concat([SIGNATURE, ...kept.map((chunk) => chunk.raw)]);
}

/** Chunk-Typ für die Ausgabe: nur druckbares ASCII, sonst `?` (kein Rohtext aus der Datei). */
export function safeType(type: string): string {
  return type.replaceAll(/[^A-Za-z0-9]/g, '?');
}

function sizeFindings(info: PngInfo, path: string): Finding[] {
  const out: Finding[] = [];
  if (info.width < MIN_IMAGE_WIDTH || info.width > MAX_IMAGE_WIDTH) {
    out.push({ kind: 'image-size', path, excerpt: `width ${String(info.width)}` });
  }
  if (info.height > MAX_IMAGE_HEIGHT || info.height === 0) {
    out.push({ kind: 'image-size', path, excerpt: `height ${String(info.height)}` });
  }
  return out;
}

/** Prüft eine PNG: Format, Größe, Pixelgrenzen und nicht erlaubte Chunks. */
export function checkPng(bytes: Uint8Array, path: string): Finding[] {
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return [{ kind: 'image-size', path, excerpt: `file ${String(bytes.byteLength)} bytes` }];
  }
  let info: PngInfo;
  try {
    info = readPngInfo(bytes);
  } catch (error) {
    if (!(error instanceof PortfolioInputError)) {
      throw error;
    }
    return [{ kind: 'image-format', path, excerpt: error.message }];
  }
  const metadata = [...new Set(info.chunks.filter((type) => !ALLOWED_PNG_CHUNKS.includes(type)))];
  return [
    ...metadata.map((type): Finding => ({ kind: 'image-metadata', path, excerpt: safeType(type) })),
    ...sizeFindings(info, path),
  ];
}
