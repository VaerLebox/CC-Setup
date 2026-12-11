import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PortfolioInputError, readSmallRegularFile } from './guards.js';

describe('readSmallRegularFile reads at most maxBytes (S2)', () => {
  it('returns a file within the limit and undefined for a missing one', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guards-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'hello');
    expect(readSmallRegularFile(file, 5, 'a')).toBe('hello');
    expect(readSmallRegularFile(path.join(dir, 'none'), 5, 'a')).toBeUndefined();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('fails when the file grows after fstat and more than maxBytes arrive', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guards-'));
    const file = path.join(dir, 'a.txt');
    fs.writeFileSync(file, 'abc');
    const real = fs.fstatSync.bind(fs);
    const spy = vi.spyOn(fs, 'fstatSync').mockImplementation((fd: number) => {
      const stat = real(fd);
      fs.appendFileSync(file, 'defghij');
      return stat;
    });
    expect(() => readSmallRegularFile(file, 5, 'a')).toThrow(PortfolioInputError);
    spy.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
