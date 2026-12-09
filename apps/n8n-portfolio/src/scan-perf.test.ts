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
    expect(elapsed).toBeLessThan(2000);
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
