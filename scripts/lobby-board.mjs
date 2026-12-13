#!/usr/bin/env node
// Fragen-Board der Agenten-Lobby (Issue #243, ADR 0009 Nachtrag). Der Moderator legt offene Fragen
// an Marc auf das Board und nimmt sie herunter, sobald Marc geantwortet hat:
//   node scripts/lobby-board.mjs add <id> "<kurztext>"   Eintrag anlegen (bekannte ID: Text ersetzen)
//   node scripts/lobby-board.mjs done <id>               Eintrag entfernen
//   node scripts/lobby-board.mjs list                    Einträge anzeigen
//   node scripts/lobby-board.mjs clear                   Board leeren
// Die Sitzung kommt aus CLAUDE_CODE_SESSION_ID (Umgebung der Bash-Werkzeuge; entspricht der
// session_id der Hooks), nie aus Argumenten. Datei: board-<sessionId>.json im Lobby-Zustandsordner,
// atomar geschrieben, höchstens 1 KiB. Die Grenzen spiegeln packages/shared/src/lobby-types.ts; ein
// Test in packages/shared prüft, dass parseLobbyBoard die Dateien akzeptiert.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, replaceFile, resolveLobbyDir } from '../.claude/hooks/lobby-event.mjs';

const BOARD_VERSION = 1;
const MAX_ENTRIES = 5;
const MAX_BYTES = 1024;
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
const ENTRY_ID = /^[A-Za-z0-9_-]{1,24}$/;
const ENTRY_TEXT = /^[\p{L}\p{N} .,:;!?()/'"+_#-]{1,60}$/u;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const STALE_MS = 4 * 60 * 60_000; // LOBBY_STALE_WAITING_MS

const USAGE = 'Usage: lobby-board.mjs add <id> "<text>" | done <id> | list | clear';

class BoardError extends Error {}

/** Gültiger Eintrag (ID, Text, ISO-Zeitstempel) oder null; fremde Felder werden verworfen. */
function validEntry(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const { id, text, ts } = raw;
  const ok =
    typeof id === 'string' &&
    ENTRY_ID.test(id) &&
    typeof text === 'string' &&
    ENTRY_TEXT.test(text) &&
    typeof ts === 'string' &&
    ts.length <= 40 &&
    ISO_DATE.test(ts) &&
    !Number.isNaN(Date.parse(ts));
  return ok ? { id, text, ts } : null;
}

/** Liest die Board-Datei: O_NOFOLLOW, reguläre Datei, höchstens 1 KiB. null = keine Datei. */
function readBoard(file, sessionId) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    if (error.code === 'ENOENT') return { entries: [] };
    throw new BoardError('Board file is not readable');
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new BoardError('Board file is invalid');
    const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
    const valid =
      parsed?.v === BOARD_VERSION &&
      parsed.sessionId === sessionId &&
      Array.isArray(parsed.entries);
    if (!valid) throw new BoardError('Board file is invalid');
    // Ungültige Einträge (z. B. von Hand bearbeitet) werden verworfen, nie ausgegeben.
    const entries = parsed.entries.map(validEntry).filter((entry) => entry !== null);
    return { entries: entries.slice(0, MAX_ENTRIES) };
  } catch (error) {
    throw error instanceof BoardError ? error : new BoardError('Board file is invalid');
  } finally {
    fs.closeSync(fd);
  }
}

/** Beschädigtes Board: `list` meldet es, alle anderen Kommandos beginnen mit einem leeren Board. */
function loadEntries(file, sessionId, command) {
  try {
    return readBoard(file, sessionId).entries;
  } catch (error) {
    if (command === 'list' || !(error instanceof BoardError)) throw error;
    return [];
  }
}

function writeBoard(dir, sessionId, entries) {
  const name = `board-${sessionId}.json`;
  if (entries.length === 0) return fs.rmSync(path.join(dir, name), { force: true });
  const content = JSON.stringify({ v: BOARD_VERSION, sessionId, entries });
  if (Buffer.byteLength(content) > MAX_BYTES) throw new BoardError('Board is too large');
  replaceFile(dir, name, content);
}

function checkId(id) {
  if (typeof id !== 'string' || !ENTRY_ID.test(id)) throw new BoardError('Invalid id');
}

function addEntry(entries, id, text, now) {
  checkId(id);
  if (typeof text !== 'string' || !ENTRY_TEXT.test(text)) throw new BoardError('Invalid text');
  const known = entries.find((entry) => entry.id === id);
  if (known !== undefined) {
    // Bekannte ID: nur der Text ändert sich, der Zeitstempel (Alter, Ton) bleibt; veraltete
    // Einträge (älter als 4 h, sonst für das Dashboard unsichtbar) erhalten einen neuen.
    const ts = now.getTime() - Date.parse(known.ts) > STALE_MS ? now.toISOString() : known.ts;
    return entries.map((e) => (e === known ? { ...known, text, ts } : e));
  }
  if (entries.length >= MAX_ENTRIES) throw new BoardError('Board is full');
  return [...entries, { id, text, ts: now.toISOString() }];
}

/** Führt ein Kommando aus; liefert den Exit-Code. `io` nimmt die Ausgabe auf (für Tests). */
export function main({ argv, env, now = new Date(), io }) {
  try {
    const [command, id, text, ...rest] = argv;
    const sessionId = env.CLAUDE_CODE_SESSION_ID;
    if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
      throw new BoardError('CLAUDE_CODE_SESSION_ID is missing or invalid');
    }
    const dir = resolveLobbyDir(env);
    if (dir === null || !ensureDir(dir)) throw new BoardError('Lobby state folder is not usable');
    const entries = loadEntries(path.join(dir, `board-${sessionId}.json`), sessionId, command);
    if (command === 'list' && argv.length === 1) {
      for (const entry of entries) io.log(`${entry.id}\t${entry.text}`);
    } else if (command === 'add' && argv.length === 3 && rest.length === 0) {
      writeBoard(dir, sessionId, addEntry(entries, id, text, now));
    } else if (command === 'done' && argv.length === 2) {
      checkId(id);
      writeBoard(
        dir,
        sessionId,
        entries.filter((entry) => entry.id !== id),
      );
    } else if (command === 'clear' && argv.length === 1) {
      writeBoard(dir, sessionId, []);
    } else {
      throw new BoardError(USAGE);
    }
    return 0;
  } catch (error) {
    // Nur feste Meldungen, keine Pfade oder Systemfehler.
    io.error(error instanceof BoardError ? error.message : 'Board could not be updated');
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const io = { log: console.log, error: console.error };
  process.exitCode = main({ argv: process.argv.slice(2), env: process.env, io });
}
