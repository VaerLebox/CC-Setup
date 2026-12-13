import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const appDir = path.resolve(import.meta.dirname, '..');
const wavPath = path.join(appDir, 'src-tauri', 'assets', 'alert.wav');
const generator = path.join(appDir, 'scripts', 'generate-alert.mjs');

describe('alert.wav', () => {
  it('is a small PCM WAV file with a valid header', async () => {
    const wav = await readFile(wavPath);
    expect(wav.length).toBeLessThan(200 * 1024);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ');
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
    expect(wav.readUInt16LE(20)).toBe(1); // PCM
    expect(wav.readUInt16LE(22)).toBe(1); // mono
    expect(wav.readUInt32LE(24)).toBe(22050);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  });

  it('lasts 0.6 to 1.2 seconds', async () => {
    const wav = await readFile(wavPath);
    const seconds = wav.readUInt32LE(40) / wav.readUInt32LE(28);
    expect(seconds).toBeGreaterThanOrEqual(0.6);
    expect(seconds).toBeLessThanOrEqual(1.2);
  });

  it('is moderately loud and starts and ends silently (no click)', async () => {
    const wav = await readFile(wavPath);
    const count = (wav.length - 44) / 2;
    let peak = 0;
    for (let i = 0; i < count; i += 1) {
      peak = Math.max(peak, Math.abs(wav.readInt16LE(44 + i * 2)));
    }
    expect(peak / 32768).toBeLessThanOrEqual(0.5);
    expect(peak / 32768).toBeGreaterThan(0.1);
    expect(Math.abs(wav.readInt16LE(44))).toBeLessThanOrEqual(1);
    expect(Math.abs(wav.readInt16LE(44 + (count - 1) * 2))).toBeLessThanOrEqual(1);
  });

  it('is reproduced exactly by the generator script', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'lobby-wav-'));
    try {
      const out = path.join(dir, 'alert.wav');
      execFileSync(process.execPath, [generator, out]);
      expect((await readFile(out)).equals(await readFile(wavPath))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
