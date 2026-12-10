import { crc32, deflateSync } from 'node:zlib';

export const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

/** Baut einen PNG-Chunk mit gültiger Prüfsumme. */
export function chunk(type: string, data: Buffer = Buffer.alloc(0)): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function ihdr(width: number, height: number): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = 8; // Bit depth
  data[9] = 0; // Grayscale
  return chunk('IHDR', data);
}

/** Pixeldaten: eine Zeile pro Bildzeile (Filter 0), alles schwarz. Klein dank Kompression. */
export function idat(width: number, height: number): Buffer {
  return chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height)));
}

export interface PngOptions {
  width?: number;
  height?: number;
  /** Zusätzliche Chunks zwischen IHDR und IDAT */
  extra?: Buffer[];
}

/** Synthetische, gültige PNG (Standard 1200x400, ohne Metadaten). */
export function makePng({ width = 1200, height = 400, extra = [] }: PngOptions = {}): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    ihdr(width, height),
    ...extra,
    idat(width, height),
    chunk('IEND'),
  ]);
}

/** Typische Metadaten-Chunks, wie sie Screenshot-Programme schreiben. */
export function metadataChunks(): Buffer[] {
  return [
    chunk('tEXt', Buffer.from('Author\0Synthetic Person')),
    chunk('iTXt', Buffer.from('Comment\0\0\0\0\0hello')),
    chunk('zTXt', Buffer.from('Note\0\0x')),
    chunk('eXIf', Buffer.from('Exif\0\0')),
    chunk('iCCP', Buffer.from('profile\0\0x')),
    chunk('tIME', Buffer.alloc(7)),
  ];
}
