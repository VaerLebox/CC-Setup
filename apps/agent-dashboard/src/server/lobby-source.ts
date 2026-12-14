import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  LOBBY_BOARD_VERSION,
  LOBBY_MAX_RECORDS,
  LOBBY_USAGE_FILE,
  LOBBY_MAX_RECORD_BYTES,
  buildLobbySnapshot,
  parseLobbyBoard,
  parseLobbyMemberRecord,
  parseLobbyUsage,
  type LobbyBoard,
  type LobbyMemberRecord,
  type LobbyUsageRecord,
  type LobbySnapshot,
  type SourceError,
} from '@cc-setup/shared';
import { readAgents, type AgentsResult } from './agents.js';
import { REPO_ROOT } from './snapshot-source.js';

// Auf Windows nicht definiert; dort wird nach dem Öffnen auf Symlinks geprüft.
const NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const NONBLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;
// Board-Dateien tragen eine Sitzungs-ID (nur Buchstaben, Ziffern, Bindestrich), die übrigen einen Schlüssel.
const MEMBER_FILE =
  /^(?:(?:session|agent|gone)-[A-Za-z0-9_-]{1,64}|board-[A-Za-z0-9-]{1,64})\.json$/;
export const AGENTS_CACHE_MS = 60_000;

// Fester Meldungskatalog (I-3): keine Pfade, keine Rohausgaben.
const FOLDER_MESSAGE = 'Zustandsordner konnte nicht gelesen werden';
const FILE_MESSAGE = 'Eine Zustandsdatei konnte nicht gelesen werden';
const INVALID_MESSAGE = 'Eine Zustandsdatei ist ungültig';
const TRUNCATED_MESSAGE = 'Zu viele Zustandsdateien, Anzeige unvollständig';
const AGENTS_MESSAGE = 'Agentenliste konnte nicht gelesen werden';

/**
 * `${XDG_STATE_HOME:-$HOME/.local/state}/cc-setup/lobby`; gleiche Regeln wie der Hook (#158).
 * Ohne absolutes XDG_STATE_HOME und ohne absolutes HOME gibt es keinen Ordner (null, #177).
 */
export function lobbyDir(env: Record<string, string | undefined>): string | null {
  const xdg = env['XDG_STATE_HOME'];
  if (xdg !== undefined && path.isAbsolute(xdg)) return path.join(xdg, 'cc-setup', 'lobby');
  const home = env['HOME'];
  if (home === undefined || !path.isAbsolute(home)) return null;
  return path.join(home, '.local', 'state', 'cc-setup', 'lobby');
}

/** ETag über den Inhalt ohne `generatedAt` (ändert sich sonst bei jeder Anfrage). */
export function lobbyEtag(snapshot: LobbySnapshot): string {
  const content = JSON.stringify({ ...snapshot, generatedAt: '' });
  return `"${createHash('sha256').update(content).digest('base64url').slice(0, 27)}"`;
}

/** Öffnet genau einmal und prüft nur das Handle; null bei Symlink, Nicht-Datei oder > 1 KiB. */
async function readSmallFile(file: string): Promise<string | null> {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP' || code === 'EISDIR') return null;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > LOBBY_MAX_RECORD_BYTES) return null;
    if (NOFOLLOW === 0 && (await lstat(file)).isSymbolicLink()) return null;
    const buffer = Buffer.alloc(LOBBY_MAX_RECORD_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return length > LOBBY_MAX_RECORD_BYTES ? null : buffer.toString('utf8', 0, length);
  } finally {
    await handle.close();
  }
}

/** Gültige, aber außerhalb des Zeitfensters liegende Datei (z. B. Rest einer abgestürzten Sitzung). */
function isExpired(text: string): boolean {
  try {
    const ts = (JSON.parse(text) as { ts?: unknown }).ts;
    return (
      typeof ts === 'string' && parseLobbyMemberRecord(text, new Date(Date.parse(ts))) !== null
    );
  } catch {
    return false;
  }
}

/** Abgelaufener, sonst gültiger Wert (kein Fehler): zu seinem eigenen Reset-Zeitpunkt noch gültig. */
function isExpiredUsage(text: string): boolean {
  try {
    const resetsAt = (JSON.parse(text) as { resetsAt?: unknown }).resetsAt;
    return (
      typeof resetsAt === 'number' &&
      parseLobbyUsage(text, new Date(resetsAt * 1000 - 1000)) !== null
    );
  } catch {
    return false;
  }
}

interface FolderRead {
  /** Inhalt von usage-5h.json; null: fehlt, nicht lesbar, Symlink oder zu groß (kein Fehler). */
  usageText?: string | null;
  /** text null: Datei nicht lesbar/zu groß/keine reguläre Datei */
  texts: { name: string; text: string | null }[];
  folderError: boolean;
  /** Mehr passende Dateien als LOBBY_MAX_RECORDS: die ältesten wurden weggelassen. */
  truncated?: boolean;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Höchstens so viele Verzeichniseinträge werden überhaupt per lstat geprüft (D-2: begrenzte Arbeit). */
export const LOBBY_MAX_SCANNED = 200;

/**
 * Die höchstens 50 neuesten passenden Dateien; Änderungszeit aus lstat (folgt keinem Symlink).
 * Geprüft werden höchstens LOBBY_MAX_SCANNED Namen (alphabetisch, damit das Ergebnis stabil ist);
 * gibt es mehr, ist das Ergebnis gekürzt und wird als SourceError gemeldet.
 */
async function newestFiles(dir: string): Promise<{ names: string[]; truncated: boolean }> {
  const matching = (await readdir(dir)).filter((n) => MEMBER_FILE.test(n)).sort();
  const scanned = matching.slice(0, LOBBY_MAX_SCANNED);
  const stamped = (
    await Promise.all(
      scanned.map(async (name) => {
        try {
          const info = await lstat(path.join(dir, name));
          return info.isFile() ? { name, mtime: info.mtimeMs } : null;
        } catch (error) {
          return isMissing(error) ? null : { name, mtime: 0 };
        }
      }),
    )
  ).filter((s) => s !== null);
  stamped.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
  const names = stamped.slice(0, LOBBY_MAX_RECORDS).map((s) => s.name);
  return { names, truncated: matching.length > LOBBY_MAX_RECORDS };
}

async function readFolder(dir: string, readFile: FileReader): Promise<FolderRead> {
  const texts: FolderRead['texts'] = [];
  const { names, truncated } = await newestFiles(dir);
  for (const name of names) {
    try {
      texts.push({ name, text: await readFile(path.join(dir, name)) });
    } catch (error) {
      if (!isMissing(error)) texts.push({ name, text: null }); // Gelöscht während des Lesens: stillschweigend weg.
    }
  }
  let usageText: string | null = null;
  try {
    usageText = await readSmallFile(path.join(dir, LOBBY_USAGE_FILE));
  } catch {
    // Anzeige ist Beiwerk: fehlend oder nicht lesbar heißt nur „kein Wert“.
  }
  return { texts, folderError: false, truncated, usageText };
}

/** Session-ID aus dem Dateinamen `board-<id>.json`. */
function boardSessionId(name: string): string {
  return name.slice('board-'.length, -'.json'.length);
}

/** Ersatz für eine unlesbare Board-Datei: ein Eintrag, damit der Alarm sichtbar bleibt. */
function unreadableBoard(name: string, now: Date): LobbyBoard {
  const sessionId = boardSessionId(name);
  return {
    v: LOBBY_BOARD_VERSION,
    sessionId,
    entries: [{ id: 'unreadable', text: 'unreadable', ts: now.toISOString() }],
  };
}

export type FileReader = (file: string) => Promise<string | null>;

export interface LobbySourceOptions {
  dir?: string;
  /** Nur für Tests (Race zwischen readdir und open). */
  readFile?: FileReader;
  readAgentList?: (repoRoot: string) => Promise<AgentsResult>;
  /** Wanduhr in ms */
  now?: () => number;
  /** Monotone Uhr (ms) für das Alter der Agentenliste. */
  monotonic?: () => number;
  /** Nur Fehlerkategorien, nie Details. */
  log?: (message: string) => void;
}

/**
 * Baut die Lobby-Funktion. Der Ordner wird nur gelesen; solange seine Änderungszeit gleich bleibt,
 * kommen die Dateien aus dem Zwischenspeicher (nur `lstat`), der Snapshot wird jedes Mal neu
 * berechnet (Alterung).
 *
 * Grenze des Caches: Er verlässt sich auf die Änderungszeit des Ordners. Der Hook (#158) schreibt per
 * atomarem rename, das ändert sie. Wird eine Datei direkt überschrieben, bleibt die Ordner-mtime
 * gleich und die Anzeige kann bis zur nächsten Ordneränderung veraltet sein.
 */
export function createLobbySource(options: LobbySourceOptions = {}): () => Promise<LobbySnapshot> {
  const dir = options.dir ?? lobbyDir(process.env);
  const readFile = options.readFile ?? readSmallFile;
  const readAgentList = options.readAgentList ?? readAgents;
  const now = options.now ?? Date.now;
  const monotonic = options.monotonic ?? (() => performance.now());
  const log = options.log ?? (() => undefined);

  let usageLoggedFor: string | null = null;

  /** Wert zum Zeitpunkt `time`; ungültiger Inhalt wird je Text nur einmal protokolliert. */
  function usageAt(text: string | null | undefined, time: Date): LobbyUsageRecord | null {
    if (text === null || text === undefined) return null;
    const usage = parseLobbyUsage(text, time);
    if (usage === null && !isExpiredUsage(text) && usageLoggedFor !== text) {
      usageLoggedFor = text;
      log('source error: lobby/usage');
    }
    return usage;
  }

  let cachedFolder: { mtimeMs: number; read: FolderRead } | undefined;
  let cachedAgents: { at: number; result: AgentsResult | null } | undefined;

  async function folder(): Promise<FolderRead> {
    if (dir === null) return { texts: [], folderError: false };
    try {
      const info = await lstat(dir);
      if (!info.isDirectory()) return { texts: [], folderError: true };
      if (cachedFolder?.mtimeMs === info.mtimeMs) return cachedFolder.read;
      const read = await readFolder(dir, readFile);
      cachedFolder = { mtimeMs: info.mtimeMs, read };
      return read;
    } catch (error) {
      cachedFolder = undefined;
      return { texts: [], folderError: !isMissing(error) };
    }
  }

  async function agents(): Promise<AgentsResult | null> {
    const age = cachedAgents === undefined ? -1 : monotonic() - cachedAgents.at;
    if (cachedAgents !== undefined && age >= 0 && age < AGENTS_CACHE_MS) return cachedAgents.result;
    let result: AgentsResult | null = null;
    try {
      result = await readAgentList(REPO_ROOT);
    } catch {
      log('source error: lobby/agents');
    }
    cachedAgents = { at: monotonic(), result };
    return result;
  }

  return async () => {
    const time = new Date(now());
    const { texts, folderError, truncated, usageText } = await folder();
    const records: LobbyMemberRecord[] = [];
    const errors: SourceError[] = [];
    const addError = (message: string): void => {
      if (!errors.some((e) => e.message === message)) errors.push({ source: 'activity', message });
    };
    if (folderError) {
      log('source error: lobby/folder');
      addError(FOLDER_MESSAGE);
    }
    if (truncated === true) {
      log('source error: lobby/truncated');
      addError(TRUNCATED_MESSAGE);
    }
    const boards: LobbyBoard[] = [];
    for (const { name, text } of texts) {
      if (name.startsWith('board-')) {
        // Fail-visible: eine nicht lesbare oder beschädigte Board-Datei zeigt den Alarm.
        const parsed = text === null ? null : parseLobbyBoard(text);
        // Die Sitzung in der Datei muss zum Dateinamen passen, sonst gilt sie als beschädigt.
        const board = parsed?.sessionId === boardSessionId(name) ? parsed : null;
        if (board === null) {
          log('source error: lobby/board');
          addError(INVALID_MESSAGE);
        }
        boards.push(board ?? unreadableBoard(name, time));
        continue;
      }
      if (text === null) {
        log('source error: lobby/file');
        addError(FILE_MESSAGE);
        continue;
      }
      const record = parseLobbyMemberRecord(text, time);
      // Abgelaufene Einträge sind kein Fehler, nur unbrauchbare Dateien.
      if (record !== null) records.push(record);
      else if (!isExpired(text)) {
        log('source error: lobby/invalid');
        addError(INVALID_MESSAGE);
      }
    }
    const agentList = await agents();
    const snapshot = buildLobbySnapshot(
      records,
      agentList?.agents ?? [],
      time,
      usageAt(usageText, time),
      boards,
    );
    if (agentList === null) errors.push({ source: 'agents', message: AGENTS_MESSAGE });
    return { ...snapshot, errors: [...errors, ...snapshot.errors] };
  };
}
