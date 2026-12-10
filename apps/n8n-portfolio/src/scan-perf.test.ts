import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

const SMALL_SIZE = 32 * 1024;
const FACTOR = 8;
const MAX_RATIO = 20;
const RUNS = 3;

function medianTime(input: string): number {
  const times: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    scanText(input);
    times.push(performance.now() - started);
  }
  times.sort((x, y) => x - y);
  return times[Math.floor(RUNS / 2)] ?? 0;
}

describe('scanText runtime', () => {
  it.each([
    ['repeated scheme starts', 'a://'],
    ['repeated nested urls', 'http://x.example.com/'],
    ['repeated userinfo', 'a://u@'],
  ])('scales linearly with input size (%s)', (_name, unit) => {
    const small = unit.repeat(Math.ceil(SMALL_SIZE / unit.length));
    const large = unit.repeat(Math.ceil((SMALL_SIZE * FACTOR) / unit.length));
    scanText(small); // warm-up (JIT), both sizes
    scanText(large);
    const ratio = medianTime(large) / Math.max(medianTime(small), 0.01);
    // Linear: ratio is about FACTOR (7-10 measured). Quadratic: about FACTOR^2 (23-35 measured). The absolute
    // speed of the runner cancels out, so slow CI machines do not cause false failures.
    expect(ratio).toBeLessThan(MAX_RATIO);
  });

  it('still finds a nested private url inside a long token', () => {
    const hits = scanText('https://example.com/?next=http://192.168.1.5/x');
    expect(hits.some((hit) => hit.kind === 'private-url' || hit.kind === 'ip-address')).toBe(true);
  });

  it('still reports a tenant uuid located after the 2048-char url window', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const hits = scanText(`https://api.example.com/${'a/'.repeat(2000)}${uuid}`);
    expect(hits.some((hit) => hit.kind === 'private-url')).toBe(true);
  });
});
