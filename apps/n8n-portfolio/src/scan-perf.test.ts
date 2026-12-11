import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

const SMALL_SIZE = 32 * 1024;
const FACTOR = 8;
// Deterministisch: gezählt wird gescannte Arbeit (Zeichen), nicht Zeit. Linear ergibt etwa FACTOR,
// quadratisch etwa FACTOR^2. Unabhängig von Runner-Geschwindigkeit, daher stabil auf CI.
const MAX_RATIO = FACTOR * 1.5;

type Exec = (this: RegExp, input: string) => RegExpExecArray | null;
// Originale werden nur gesichert und per `.call` mit korrektem `this` aufgerufen.
/* eslint-disable @typescript-eslint/unbound-method -- Originalmethoden zum späteren Zurücksetzen und Aufrufen mit `.call` */
const originalExec: Exec = RegExp.prototype.exec;
const originalSlice = String.prototype.slice;
const originalIndexOf = String.prototype.indexOf;
/* eslint-enable @typescript-eslint/unbound-method */

/** Zählt Regex-Scanweite sowie Länge/Suchweite von `slice` und `indexOf` während `scanText`. */
function countWork(input: string): number {
  let work = 0;
  let counting = true;
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    const from = this.global || this.sticky ? this.lastIndex : 0;
    const match = originalExec.call(this, text);
    work += (match === null ? text.length : match.index + match[0].length) - from;
    return match;
  };
  String.prototype.slice = function (this: string, start?: number, end?: number) {
    const result = originalSlice.call(this, start, end);
    if (counting) work += result.length;
    return result;
  };
  String.prototype.indexOf = function (this: string, search: string, position?: number) {
    const from = position ?? 0;
    const found = originalIndexOf.call(this, search, from);
    if (counting) work += (found < 0 ? this.length : found) - from;
    return found;
  };
  try {
    scanText(input);
  } finally {
    counting = false;
    RegExp.prototype.exec = originalExec;
    String.prototype.slice = originalSlice;
    String.prototype.indexOf = originalIndexOf;
  }
  return work;
}

describe('scanText runtime', () => {
  it.each([
    ['repeated scheme starts', 'a://'],
    ['repeated nested urls', 'http://x.example.com/'],
    ['repeated userinfo', 'a://u@'],
  ])('scales linearly with input size (%s)', (_name, unit) => {
    const small = unit.repeat(Math.ceil(SMALL_SIZE / unit.length));
    const large = unit.repeat(Math.ceil((SMALL_SIZE * FACTOR) / unit.length));
    const ratio = countWork(large) / Math.max(countWork(small), 1);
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
