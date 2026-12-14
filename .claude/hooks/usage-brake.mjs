#!/usr/bin/env node
// Verbrauchsbremse (#279): liest usage-7d.json (geschrieben von lobby-statusline.mjs) und
// warnt ab WARN_PERCENT bzw. lehnt Tool-Aufrufe ab BLOCK_PERCENT ab, bis resets_at vorbei ist.
// Fehlender, kaputter, unplausibler oder abgelaufener Wert gilt als unbekannt: nie blockieren.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLobbyDir } from './lobby-event.mjs';

export const WARN_PERCENT = 90;
export const BLOCK_PERCENT = 95;
const WEEK_FILE = 'usage-7d.json';
const MAX_FILE_BYTES = 1024;

/** Liefert die PreToolUse-Ausgabe (Objekt) oder null, wenn nichts zu tun ist. */
export function evaluate(text, nowMs) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { sevenDayPercent: percent, resetsAt } = data;
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) {
    return null;
  }
  if (typeof resetsAt !== 'number' || !Number.isSafeInteger(resetsAt)) return null;
  if (resetsAt * 1000 <= nowMs) return null;
  const until = new Date(resetsAt * 1000).toLocaleString('de-DE');
  if (percent >= BLOCK_PERCENT) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Das Wochenlimit ist zu ${percent} % verbraucht (Bremse ab ${BLOCK_PERCENT} %). Tool-Aufrufe sind gesperrt, bis das Limit am ${until} zurückgesetzt wird. Bitte Marc informieren.`,
      },
    };
  }
  if (percent >= WARN_PERCENT) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: `Warnung: Das Wochenlimit ist zu ${percent} % verbraucht (Sperre ab ${BLOCK_PERCENT} %, Reset am ${until}). Der Moderator startet keine neuen Agenten und informiert Marc.`,
      },
    };
  }
  return null;
}

function readUsageFile(env) {
  const dir = resolveLobbyDir(env);
  if (dir === null) return null;
  let fd;
  try {
    fd = fs.openSync(
      path.join(dir, WEEK_FILE),
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return length > MAX_FILE_BYTES ? null : buffer.toString('utf8', 0, length);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function main() {
  try {
    const text = readUsageFile(process.env);
    const output = text === null ? null : evaluate(text, Date.now());
    if (output !== null) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Unbekannt = nicht blockieren.
  }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
