import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

describe('scanText runtime', () => {
  it.each([
    ['repeated scheme starts', 'a://'],
    ['repeated nested urls', 'http://x.example.com/'],
    ['repeated userinfo', 'a://u@'],
  ])('stays linear on a 1 MB adversarial input (%s)', (name, unit) => {
    const input = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
    const started = performance.now();
    scanText(input);
    const elapsed = performance.now() - started;
    console.log(`${name}: ${String(Math.round(elapsed))} ms`);
    expect(elapsed).toBeLessThan(2000);
  });

  it('still finds a nested private url inside a long token', () => {
    const hits = scanText('https://example.com/?next=http://192.168.1.5/x');
    expect(hits.some((hit) => hit.kind === 'private-url' || hit.kind === 'ip-address')).toBe(true);
  });
});
