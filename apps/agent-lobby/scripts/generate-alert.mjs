// Erzeugt src-tauri/assets/alert.wav: weicher zweistufiger Glockenton (reiner Sinus).
// Aufruf: node scripts/generate-alert.mjs [Zielpfad]
// Parameter (Ergebnis ist deterministisch):
//   Format      PCM, 16 Bit, mono, 22050 Hz
//   Töne        C5 (523,25 Hz) bei 0 s, E5 (659,25 Hz) bei 0,20 s; je Sinus + 2. Teilton (Faktor 2, Pegel 0,12)
//   Einsatz     20 ms Cosinus-Anstieg (kein Klick)
//   Ausklingen  exponentiell, Zeitkonstante 0,22 s; letzte 150 ms zusätzlich Cosinus-Ausblendung auf 0
//   Dauer       1,0 s
//   Pegel       Spitze auf 0,35 der Vollaussteuerung normiert (ca. -9 dBFS)
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 22050;
const DURATION_S = 1.0;
const PEAK = 0.35;
const ATTACK_S = 0.02;
const FADE_OUT_S = 0.15;
const DECAY_TAU_S = 0.22;
const OVERTONE_LEVEL = 0.12;
const NOTES = [
  { freq: 523.25, start: 0 },
  { freq: 659.25, start: 0.2 },
];

function noteSample(note, t) {
  const local = t - note.start;
  if (local < 0) return 0;
  const attack = local < ATTACK_S ? 0.5 - 0.5 * Math.cos((Math.PI * local) / ATTACK_S) : 1;
  const phase = 2 * Math.PI * note.freq * local;
  const tone = Math.sin(phase) + OVERTONE_LEVEL * Math.sin(2 * phase);
  return tone * attack * Math.exp(-local / DECAY_TAU_S);
}

function buildAlertWav() {
  const count = Math.round(SAMPLE_RATE * DURATION_S);
  const raw = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const left = DURATION_S - t;
    const fade = left < FADE_OUT_S ? 0.5 - 0.5 * Math.cos((Math.PI * left) / FADE_OUT_S) : 1;
    raw[i] = NOTES.reduce((sum, note) => sum + noteSample(note, t), 0) * fade;
  }
  const maxAbs = raw.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  const dataSize = count * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < count; i += 1) {
    buf.writeInt16LE(Math.round((raw[i] / maxAbs) * PEAK * 32767), 44 + i * 2);
  }
  return buf;
}

const target =
  process.argv[2] ?? path.join(import.meta.dirname, '..', 'src-tauri', 'assets', 'alert.wav');
writeFileSync(target, buildAlertWav());
