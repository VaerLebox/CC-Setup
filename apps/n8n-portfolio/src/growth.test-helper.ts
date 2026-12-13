import { performance } from 'node:perf_hooks';

// Gemeinsame Wachstumsprüfung gegen ReDoS: vergleicht gleich viel Arbeit auf kleiner und großer
// Eingabe, statt eine absolute Zeit zu prüfen (die hängt vom Runner ab).
// Die kleine Eingabe (Länge / FACTOR) wird FACTOR-mal verarbeitet, die große einmal.
// Linear: Verhältnis ca. 1. Quadratisch: ca. FACTOR (8). Kubisch: ca. FACTOR^2 (64).
// Je Seite zählt das Minimum aus RUNS Läufen, das filtert Lastspitzen auf CI-Runnern.
export const FACTOR = 8;
export const RUNS = 5;
// Grenze: deutlich über linear (Messwerte siehe PR), klar unter quadratisch (8).
export const MAX_GROWTH = 2.5;
// Untergrenze für den Nenner, damit Messrauschen bei sehr kurzen Läufen das Verhältnis nicht treibt.
const MIN_DENOMINATOR_MS = 1;
// Nur Schutz vor einem hängenden Test, keine Leistungsgrenze.
export const TIMEOUT_MS = 30_000;

function elapsed(work: () => void): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

export interface Growth {
  ratio: number;
  largeMs: number;
}

export function measureGrowth(
  make: (length: number) => string,
  length: number,
  run: (text: string) => void,
): Growth {
  const small = make(Math.floor(length / FACTOR));
  const large = make(length);
  run(small); // Aufwärmen
  run(large);
  let smallBest = Infinity;
  let largeBest = Infinity;
  for (let i = 0; i < RUNS; i++) {
    smallBest = Math.min(
      smallBest,
      elapsed(() => {
        for (let j = 0; j < FACTOR; j++) run(small);
      }),
    );
    largeBest = Math.min(
      largeBest,
      elapsed(() => {
        run(large);
      }),
    );
  }
  return { ratio: largeBest / Math.max(smallBest, MIN_DENOMINATOR_MS), largeMs: largeBest };
}
