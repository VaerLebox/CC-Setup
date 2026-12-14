#!/usr/bin/env node
// Statuszeilen-Skript der Lobby (ADR 0010): zeigt "5h 23 %" im Terminal und legt dieselben zwei
// Zahlen in usage-5h.json im Lobby-Ordner ab. Übernommen werden nur rate_limits.five_hour.
// used_percentage und .resets_at; die Ausgabe wird allein aus den geprüften Zahlen gebaut, damit
// keine Steuerzeichen aus stdin ins Terminal gelangen. Exit-Code immer 0.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, readInput, replaceFile, resolveLobbyDir } from './lobby-event.mjs';

const USAGE_FILE = 'usage-5h.json';
const USAGE_VERSION = 1;
const MAX_FILE_BYTES = 1024;
// Spiegelt LOBBY_USAGE_MAX_AHEAD_MS (packages/shared): 5 h plus 60 s Uhrenabweichung.
const MAX_AHEAD_MS = 5 * 60 * 60_000 + 60_000;
// Wochenlimit (#279): 7 Tage plus 60 s Uhrenabweichung; Datei usage-7d.json für usage-brake.mjs.
const WEEK_FILE = 'usage-7d.json';
const WEEK_MAX_AHEAD_MS = 7 * 24 * 60 * 60_000 + 60_000;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Liefert { percent, resetsAt } aus dem Statuszeilen-JSON oder null, wenn nichts Gültiges drinsteht. */
export function extractUsage(
  input,
  nowMs,
  key = 'five_hour',
  maxAheadMs = MAX_AHEAD_MS,
  round = Math.round,
) {
  const limit = isObject(input) && isObject(input.rate_limits) ? input.rate_limits[key] : null;
  if (!isObject(limit)) return null;
  const { used_percentage: percent, resets_at: resetsAt } = limit;
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) {
    return null;
  }
  if (typeof resetsAt !== 'number' || !Number.isSafeInteger(resetsAt)) return null;
  const resetMs = resetsAt * 1000;
  if (resetMs <= nowMs || resetMs > nowMs + maxAheadMs) return null;
  return { percent: round(percent), resetsAt };
}

/** Bestehenden Inhalt lesen: O_NOFOLLOW, höchstens 1 KiB; alles Unlesbare zählt als "anders". */
function readExisting(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return length > MAX_FILE_BYTES ? null : buffer.toString('utf8', 0, length);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Schreibt usage-5h.json atomar, aber nur bei geändertem Inhalt. Wirft bei Fehlern. */
export function writeUsage(usage, env) {
  writeFileIfChanged(env, USAGE_FILE, {
    v: USAGE_VERSION,
    fiveHourPercent: usage.percent,
    resetsAt: usage.resetsAt,
  });
}

/** Schreibt usage-7d.json (Wochenlimit) nach demselben Muster. Wirft bei Fehlern. */
export function writeWeeklyUsage(usage, env) {
  writeFileIfChanged(env, WEEK_FILE, {
    v: USAGE_VERSION,
    sevenDayPercent: usage.percent,
    resetsAt: usage.resetsAt,
  });
}

/** Löscht usage-7d.json, wenn kein gültiger Wochenwert mehr vorliegt (veralteter Wert sperrt nie). */
export function removeWeeklyUsage(env) {
  const dir = resolveLobbyDir(env);
  if (dir === null) return;
  try {
    fs.unlinkSync(path.join(dir, WEEK_FILE));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function writeFileIfChanged(env, name, data) {
  const dir = resolveLobbyDir(env);
  if (dir === null || !ensureDir(dir)) return;
  const content = JSON.stringify(data);
  if (readExisting(path.join(dir, name)) === content) return;
  replaceFile(dir, name, content);
}

async function main() {
  process.on('uncaughtException', () => process.exit(0));
  let usage = null;
  try {
    const text = await readInput();
    if (text !== null) {
      const input = JSON.parse(text);
      const now = Date.now();
      usage = extractUsage(input, now);
      // Abrunden (94,6 -> 94): die Bremse darf nicht früher greifen als die angezeigte Zahl.
      const weekly = extractUsage(input, now, 'seven_day', WEEK_MAX_AHEAD_MS, Math.floor);
      if (weekly !== null) writeWeeklyUsage(weekly, process.env);
      else removeWeeklyUsage(process.env);
      if (usage !== null) writeUsage(usage, process.env);
    }
  } catch {
    // Bewusst still: Schreibfehler ändern die Ausgabe nicht, die Statuszeile darf nie ausfallen.
  }
  process.stdout.write(usage === null ? '5h –\n' : `5h ${usage.percent} %\n`, () =>
    process.exit(0),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
