import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const appDir = path.resolve(import.meta.dirname, '..');
const icoPath = path.join(appDir, 'src-tauri', 'icons', 'icon.ico');
const generator = path.join(appDir, 'scripts', 'generate-icon.mjs');

describe('icon.ico', () => {
  it('has an ICO header with the five expected sizes', async () => {
    const ico = await readFile(icoPath);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(5);
    const sizes = [0, 1, 2, 3, 4].map((i) => ico[6 + i * 16] || 256);
    expect(sizes).toEqual([16, 24, 32, 48, 256]);
  });

  it('embeds PNG images that lie inside the file', async () => {
    const ico = await readFile(icoPath);
    for (let i = 0; i < 5; i += 1) {
      const size = ico.readUInt32LE(6 + i * 16 + 8);
      const offset = ico.readUInt32LE(6 + i * 16 + 12);
      expect(offset + size).toBeLessThanOrEqual(ico.length);
      expect(ico.toString('ascii', offset + 1, offset + 4)).toBe('PNG');
    }
  });

  it('is reproduced byte for byte by the generator', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'lobby-icon-'));
    try {
      const out = path.join(dir, 'icon.ico');
      execFileSync(process.execPath, [generator, out]);
      expect((await readFile(out)).equals(await readFile(icoPath))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
