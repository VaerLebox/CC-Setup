import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

const SMALL_SIZE = 32 * 1024;
const FACTOR = 8;
// Zwei Prüfungen, weil keine allein reicht:
// 1. Arbeitszähler (deterministisch, unabhängig von Runner-Geschwindigkeit): fängt Arbeit auf
//    JS-Ebene (Schleifen über Treffer, `slice`, `indexOf`, Regex-Aufrufe pro Startposition).
//    Gezählt werden: RegExp.prototype.exec (bei Treffer Spanne bis Trefferende, sonst bis
//    Textende; dadurch indirekt auch match/matchAll/replace/test/Schleifen mit `exec`),
//    String.prototype.slice (Ergebnislänge) und String.prototype.indexOf (Suchweite).
//    NICHT gezählt: includes, startsWith, endsWith, split(string), lastIndexOf, Array.from/for-of
//    über Strings, Set-/Map-Zugriffe, charAt/Indexzugriff und Teilschritte innerhalb eines
//    einzelnen exec-Aufrufs. Der Zähler misst die Trefferspanne, nicht die Engine-Schritte.
// 2. Grobe Zeitgrenze für Backtracking INNERHALB eines Regex-Aufrufs (der eigentliche ReDoS-Fall),
//    den der Zähler nicht sieht. Verhältnis der Mediane aus RUNS Läufen. Gemessen lokal: linear
//    etwa 5 bis 8 (je Einheit), mit Backtracking-Mutation 36 bis 75 (theoretisch FACTOR^2 = 64).
//    Grenze 24 liegt 3x über linear und unter allen gemessenen Mutationswerten; der Median
//    aus 5 Läufen glättet einzelne Ausreißer (frühere Einzelmessungen auf Windows-CI: 25,7/26,6).
const MAX_WORK_RATIO = FACTOR * 1.5;
const MAX_TIME_RATIO = 24;
const RUNS = 5;
// Nur Schutz vor einem hängenden Test (z. B. bei quadratischem Backtracking), keine Leistungsgrenze.
const TEST_TIMEOUT_MS = 60_000;

type Exec = (this: RegExp, input: string) => RegExpExecArray | null;
// Originale werden nur gesichert und per `.call` mit korrektem `this` aufgerufen.
/* eslint-disable @typescript-eslint/unbound-method -- Originalmethoden zum späteren Zurücksetzen und Aufrufen mit `.call` */
const originalExec: Exec = RegExp.prototype.exec;
const originalSlice = String.prototype.slice;
const originalIndexOf = String.prototype.indexOf;
/* eslint-enable @typescript-eslint/unbound-method */

class BudgetExceeded extends Error {}

/**
 * Zählt Regex-Scanweite sowie Länge/Suchweite von `slice` und `indexOf` während `scanText`.
 * Überschreitet die Arbeit `budget`, wird abgebrochen und Infinity geliefert, damit ein
 * quadratischer Fehler schnell fehlschlägt statt minutenlang zu laufen.
 */
function countWork(input: string, budget = Infinity): number {
  let work = 0;
  let counting = true;
  const add = (amount: number): void => {
    work += amount;
    if (work > budget) throw new BudgetExceeded('work budget exceeded');
  };
  RegExp.prototype.exec = function (this: RegExp, text: string) {
    const from = this.global || this.sticky ? this.lastIndex : 0;
    const match = originalExec.call(this, text);
    add((match === null ? text.length : match.index + match[0].length) - from);
    return match;
  };
  String.prototype.slice = function (this: string, start?: number, end?: number) {
    const result = originalSlice.call(this, start, end);
    if (counting) add(result.length);
    return result;
  };
  String.prototype.indexOf = function (this: string, search: string, position?: number) {
    const from = position ?? 0;
    const found = originalIndexOf.call(this, search, from);
    if (counting) add((found < 0 ? this.length : found) - from);
    return found;
  };
  try {
    scanText(input);
  } catch (error) {
    if (!(error instanceof BudgetExceeded)) throw error;
    return Infinity;
  } finally {
    counting = false;
    RegExp.prototype.exec = originalExec;
    String.prototype.slice = originalSlice;
    String.prototype.indexOf = originalIndexOf;
  }
  return work;
}

/** Median der Laufzeit von `scanText` in Millisekunden über RUNS Läufe (nach einem Aufwärmlauf). */
function medianMillis(input: string): number {
  scanText(input);
  const times: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const start = performance.now();
    scanText(input);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(RUNS / 2)] ?? 0;
}

describe('scanText runtime', () => {
  it.each([
    ['repeated scheme starts', 'a://'],
    ['repeated nested urls', 'http://x.example.com/'],
    ['repeated userinfo', 'a://u@'],
  ])(
    'scales linearly with input size (%s)',
    (_name, unit) => {
      const small = unit.repeat(Math.ceil(SMALL_SIZE / unit.length));
      const large = unit.repeat(Math.ceil((SMALL_SIZE * FACTOR) / unit.length));
      const smallWork = Math.max(countWork(small), 1);
      const workRatio = countWork(large, smallWork * MAX_WORK_RATIO) / smallWork;
      expect(workRatio).toBeLessThan(MAX_WORK_RATIO);
      const timeRatio = medianMillis(large) / Math.max(medianMillis(small), 0.1);
      expect(timeRatio).toBeLessThan(MAX_TIME_RATIO);
    },
    TEST_TIMEOUT_MS,
  );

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
