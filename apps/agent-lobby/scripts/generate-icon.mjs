// Erzeugt src-tauri/icons/icon.ico aus den Pixeldaten des Maskottchens (src/mascot-pixels.json).
// Aufruf: node scripts/generate-icon.mjs [Zielpfad]
// Ergebnis ist deterministisch: PNG-Bilder (RGBA) in 16/24/32/48/256 px, transparenter Hintergrund,
// Figur mit ganzzahligem Faktor (scharfe Pixel) zentriert; Farben aus der JSON-Datei (Moderator-Orange).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const SIZES = [16, 24, 32, 48, 256];
const pixels = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '..', 'src', 'mascot-pixels.json'), 'utf8'),
);

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
}

function renderRgba(size) {
  const scale = Math.max(1, Math.floor(size / pixels.width));
  const offX = Math.floor((size - pixels.width * scale) / 2);
  const offY = Math.floor((size - pixels.height * scale) / 2);
  const rgba = Buffer.alloc(size * size * 4);
  const fill = (rects, color) => {
    const [r, g, b] = hexToRgb(color);
    for (const [rx, ry, rw, rh] of rects) {
      for (let y = offY + ry * scale; y < offY + (ry + rh) * scale; y += 1) {
        for (let x = offX + rx * scale; x < offX + (rx + rw) * scale; x += 1) {
          rgba.set([r, g, b, 255], (y * size + x) * 4);
        }
      }
    }
  };
  fill(pixels.body, pixels.bodyColor);
  fill(pixels.eyes, pixels.eyeColor);
  return rgba;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8 Bit, RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1)); // je Zeile Filtertyp 0
  for (let y = 0; y < size; y += 1) {
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildIco() {
  const images = SIZES.map((size) => encodePng(size, renderRgba(size)));
  const header = Buffer.alloc(6 + 16 * SIZES.length);
  header.writeUInt16LE(1, 2); // Typ: Icon
  header.writeUInt16LE(SIZES.length, 4);
  let offset = header.length;
  SIZES.forEach((size, i) => {
    const at = 6 + i * 16;
    header[at] = size === 256 ? 0 : size; // 0 bedeutet 256
    header[at + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, at + 4); // Farbebenen
    header.writeUInt16LE(32, at + 6); // Bit pro Pixel
    header.writeUInt32LE(images[i].length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  return Buffer.concat([header, ...images]);
}

const target =
  process.argv[2] ?? path.join(import.meta.dirname, '..', 'src-tauri', 'icons', 'icon.ico');
writeFileSync(target, buildIco());
