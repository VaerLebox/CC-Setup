#!/usr/bin/env node
// Lobby-Hook: schreibt den aktuellen Zustand eines Mitglieds (Sitzung oder Subagent) in eine kleine
// Datei. Schreibt NIE auf stdout/stderr und endet IMMER mit Exit 0 (Bedrohungsmodell T-1): Ausgabe
// kann bei PermissionRequest/PreToolUse als Entscheidung und bei SessionStart als Kontext gelten.
// Es werden nur Werte aus festen Listen und geprüfte IDs geschrieben, nie Freitext (T-3, I-1).
// Die Listen unten spiegeln packages/shared/src/lobby-types.ts; ein Test in packages/shared prüft,
// dass die Dateien von parseLobbyMemberRecord akzeptiert werden.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECORD_VERSION = 1;
export const MAX_STDIN_BYTES = 64 * 1024;
export const STDIN_TIMEOUT_MS = 1000;
const MAX_RECORD_BYTES = 1024;
const MAX_FILE_AGE_MS = 24 * 60 * 60_000;
// Spiegelt LOBBY_GONE_MARKER_MS (packages/shared): Grabsteine älter als 10 min werden aufgeräumt.
const GONE_MARKER_MS = 10 * 60_000;
const MAX_BACKGROUND_TASKS = 50;
const MAX_COMMAND_CHARS = 300;
const MAX_PROMPT_PREFIX_CHARS = 100;
const QUESTION_TAIL_CHARS = 500;
// Feste Liste automatischer Eingaben, die kein Mensch getippt hat (ADR 0009, Abschnitt 2). Die
// Präfixe stammen aus Beobachtung (Transkript der Moderator-Sitzung, Test-Sitzung mit Hook), nicht
// aus offizieller Doku: Task-Benachrichtigungen beginnen mit <task-notification>. Agenten-
// Rückmeldungen stehen in der Warteschlange als <agent-message from=...>; "Another Claude session
// sent a message:" ist die Darstellung davon im Transkript. <system-reminder> sind eingeschobene
// Systemhinweise. Seit #236: Hand-back-Rumpf und Fortsetzung nach dem Nutzungslimit (Transkript:
// origin.kind auto-continuation; die Hook-Eingabe hat kein origin-Feld, belegt per Mitschnitt).
// Ohne Treffer gilt die Eingabe als Marc (Rückfall: Alarm endet früher, nie länger).
export const AUTOMATIC_PROMPT_PREFIXES = [
  '<task-notification>',
  'Another Claude session sent a message:',
  '<agent-message',
  '<system-reminder>',
  '[Subagent hand-back]',
  'Your claude.ai usage limit has reset.',
];

const WRITE_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Notification',
  'SubagentStart',
  'Stop',
  'StopFailure',
  'Interrupt',
];
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest'];
const TOOLS = [
  'Bash',
  'PowerShell',
  'Edit',
  'Write',
  'NotebookEdit',
  'Read',
  'Grep',
  'Glob',
  'WebSearch',
  'WebFetch',
  'Agent',
  'AskUserQuestion',
];
const NOTIFICATIONS = ['permission_prompt', 'elicitation_dialog', 'agent_needs_input'];
const ERRORS = [
  'rate_limit',
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'billing_error',
  'invalid_request',
  'model_not_found',
  'server_error',
  'max_output_tokens',
  'cloud_credential_error',
];

const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const AGENT_TYPE = /^[A-Za-z0-9:_-]{1,64}$/;
const SESSION_FILE = /^session-[A-Za-z0-9-]{1,64}\.json$/;
const AGENT_FILE = /^agent-[A-Za-z0-9_-]{1,64}\.json$/;
const GONE_FILE = /^gone-[A-Za-z0-9_-]{1,64}\.json$/;
const NEEDS_USER_FILE = /^needs-user-[A-Za-z0-9-]{1,64}\.json$/;
const TEMP_FILE = /^\.tmp-/;
// Feste Testbefehl-Liste (nur der Anfang des Befehls, ohne verschachtelte Wiederholungen).
const TEST_COMMAND =
  /^(?:(?:pnpm|npm) (?:run )?(?:test|verify)(?::[a-z-]{1,20})?|(?:pnpm exec |npx )?vitest|node --test)(?: |$)/;

// Wartet auf GitHub-Prüfungen: nur `gh pr checks … --watch` und `gh run watch`, am Anfang des
// Befehls oder nach `&&`/`;`, optional mit einfachem Präfix `timeout <n> `. Keine Verschachtelung,
// linear auf höchstens 300 Zeichen. Nicht erkannt (Alarm statt "wartet auf Prüfungen"):
// Subshells, `env X=1 gh …`, `watch gh …`, Pipes, andere Präfixe, Befehle nach `||`.
const CHECKS_COMMAND =
  /(?:^|&&\s*|;\s*)(?:timeout \d{1,6}[smhd]? )?gh (?:pr checks\b[^;&|]*--watch\b|run watch\b)/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);

/** Zustandsordner nur aus XDG_STATE_HOME (absolut) oder HOME, nie aus Eingabefeldern (T-2). */
export function resolveLobbyDir(env) {
  const xdg = env.XDG_STATE_HOME;
  if (typeof xdg === 'string' && path.isAbsolute(xdg)) return path.join(xdg, 'cc-setup', 'lobby');
  const home = env.HOME;
  if (typeof home !== 'string' || home === '' || !path.isAbsolute(home)) return null;
  return path.join(home, '.local', 'state', 'cc-setup', 'lobby');
}

function toolName(raw) {
  if (typeof raw !== 'string') return 'other';
  if (raw.startsWith('mcp__')) return 'mcp';
  return TOOLS.includes(raw) ? raw : 'other';
}

function commandKind(input) {
  const command = isObject(input.tool_input) ? input.tool_input.command : undefined;
  if (typeof command !== 'string') return 'other';
  return TEST_COMMAND.test(command.slice(0, 200).trimStart()) ? 'test' : 'other';
}

/**
 * Wertet background_tasks eines Stop aus: 'agents', 'checks' oder null ("braucht Marc").
 * Liest nur type und die ersten 300 Zeichen von command; nichts davon wird gespeichert.
 */
export function classifyBackgroundTasks(tasks) {
  if (!Array.isArray(tasks)) return null;
  const entries = tasks.slice(0, MAX_BACKGROUND_TASKS).filter(isObject);
  if (entries.some((task) => task.type === 'subagent')) return 'agents';
  const watching = entries.some(
    (task) =>
      (task.type === 'shell' || task.type === 'monitor') &&
      typeof task.command === 'string' &&
      CHECKS_COMMAND.test(task.command.slice(0, MAX_COMMAND_CHARS).trimStart()),
  );
  return watching ? 'checks' : null;
}

/** Automatische Eingabe (z. B. Hintergrund-Agent meldet sich) statt Marc; nur der Anfang zählt. */
export function isAutomaticPrompt(prompt) {
  if (typeof prompt !== 'string') return false;
  const start = prompt.slice(0, MAX_PROMPT_PREFIX_CHARS * 2).trimStart();
  const head = start.slice(0, MAX_PROMPT_PREFIX_CHARS);
  return AUTOMATIC_PROMPT_PREFIXES.some((prefix) => head.startsWith(prefix));
}

const TRAILING_MARKUP = new Set([
  ' ',
  '\t',
  '\r',
  '\n',
  '*',
  '_',
  ')',
  '"',
  "'",
  '`',
  '\u201D',
  '\u201C',
  '\u00BB',
]);

function trimTrailingMarkup(text) {
  let end = text.length;
  while (end > 0 && TRAILING_MARKUP.has(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/**
 * Endet die letzte Antwort mit einer Frage an Marc? Nur die letzten 500 Zeichen, nur der letzte
 * Absatz (nach der letzten Leerzeile) und dessen Ende; nichts davon wird gespeichert. Markdown,
 * Anführungszeichen und Klammern am Ende zählen nicht; eine Klammergruppe ohne "?" nach dem "?"
 * (z. B. "(ja/nein)") ist erlaubt.
 */
export function endsWithQuestion(message) {
  if (typeof message !== 'string') return false;
  const tail = message.slice(-QUESTION_TAIL_CHARS).trimEnd();
  const blank = tail.lastIndexOf('\n\n');
  const paragraph = blank < 0 ? tail : tail.slice(blank + 2);
  const core = trimTrailingMarkup(paragraph);
  if (core.endsWith('?')) return true;
  const open = paragraph.lastIndexOf('(');
  if (open < 0 || !paragraph.trimEnd().endsWith(')')) return false;
  if (paragraph.slice(open).includes('?')) return false;
  return trimTrailingMarkup(paragraph.slice(0, open)).endsWith('?');
}

/** Baut den Datensatz aus einem neuen Objekt; unbekannte Eingabefelder gehen nie hinein. */
export function buildRecord(input, event, now) {
  const record = { v: RECORD_VERSION, ts: now.toISOString(), event, sessionId: input.session_id };
  if (input.agent_id !== undefined) {
    record.agentId = input.agent_id;
    // 'moderator' ist für die Hauptsession reserviert, ungültige Namen entfallen.
    if (matches(input.agent_type, AGENT_TYPE) && input.agent_type !== 'moderator') {
      record.agentType = input.agent_type;
    }
  }
  if (TOOL_EVENTS.includes(event)) {
    record.tool = toolName(input.tool_name);
    if (record.tool === 'Bash' || record.tool === 'PowerShell') {
      record.commandKind = commandKind(input);
    }
  }
  if (event === 'Notification') record.notification = input.notification_type;
  if (event === 'Stop' && input.agent_id === undefined) {
    const waitingOn = classifyBackgroundTasks(input.background_tasks);
    if (waitingOn !== null) record.waitingOn = waitingOn;
  }
  if (event === 'StopFailure') {
    record.error = ERRORS.includes(input.error) ? input.error : 'unknown';
  }
  return record;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  const ownUser = process.getuid === undefined || stat.uid === process.getuid();
  if (!stat.isDirectory() || !ownUser) return false;
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) fs.chmodSync(dir, 0o700);
  return true;
}

/** Atomar ersetzen: Temp-Datei im selben Ordner (O_EXCL, O_NOFOLLOW, 0600), dann rename. */
export function replaceFile(dir, name, content) {
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  const temp = path.join(dir, `.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
  let fd;
  try {
    fd = fs.openSync(temp, flags, 0o600);
    fs.writeSync(fd, content);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, path.join(dir, name));
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function removeFile(dir, name) {
  fs.rmSync(path.join(dir, name), { force: true });
}

/** Liest nur die sessionId einer agent-Datei: O_NOFOLLOW, reguläre Datei, höchstens 1 KiB (T-5). */
function readSessionIdOf(dir, name) {
  let fd;
  try {
    fd = fs.openSync(path.join(dir, name), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) return null;
    // Puffer mit 1 Byte Reserve: wächst die Datei nach fstat, wird sie verworfen.
    const buffer = Buffer.alloc(MAX_RECORD_BYTES + 1);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (length > MAX_RECORD_BYTES) return null;
    const parsed = JSON.parse(buffer.toString('utf8', 0, length));
    return isObject(parsed) && matches(parsed.sessionId, SESSION_ID) ? parsed.sessionId : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function removeSessionFiles(dir, sessionId) {
  removeFile(dir, `session-${sessionId}.json`);
  removeFile(dir, `needs-user-${sessionId}.json`);
  for (const name of fs.readdirSync(dir)) {
    const ownable = AGENT_FILE.test(name) || GONE_FILE.test(name);
    if (ownable && readSessionIdOf(dir, name) === sessionId) removeFile(dir, name);
  }
}

/** Grabsteine älter als 10 min samt eventuell nachträglich entstandener Agentendatei löschen. */
function removeOldGraves(dir, nowMs) {
  for (const name of fs.readdirSync(dir)) {
    if (!GONE_FILE.test(name)) continue;
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      if (!stat.isFile() || nowMs - stat.mtimeMs <= GONE_MARKER_MS) continue;
      removeFile(dir, name);
      removeFile(dir, `agent-${name.slice('gone-'.length)}`);
    } catch {
      // Datei ist inzwischen weg (anderer Hook): nichts zu tun.
    }
  }
}

/** Grabstein zuerst, dann Agentendatei löschen: ein später Hook darf sie nicht neu anlegen. */
function writeGrave(dir, input, now) {
  const record = {
    v: RECORD_VERSION,
    ts: now.toISOString(),
    event: 'SubagentStop',
    sessionId: input.session_id,
    agentId: input.agent_id,
    marker: 'agent-gone',
  };
  replaceFile(dir, `gone-${input.agent_id}.json`, JSON.stringify(record));
  removeFile(dir, `agent-${input.agent_id}.json`);
}

function writeNeedsUser(dir, input, now) {
  const record = {
    v: RECORD_VERSION,
    ts: now.toISOString(),
    event: 'Stop',
    sessionId: input.session_id,
    marker: 'needs-user',
  };
  replaceFile(dir, `needs-user-${input.session_id}.json`, JSON.stringify(record));
}

function removeOldFiles(dir, nowMs) {
  for (const name of fs.readdirSync(dir)) {
    const known = [SESSION_FILE, AGENT_FILE, GONE_FILE, NEEDS_USER_FILE, TEMP_FILE];
    if (!known.some((pattern) => pattern.test(name))) continue;
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      if (stat.isFile() && nowMs - stat.mtimeMs > MAX_FILE_AGE_MS) removeFile(dir, name);
    } catch {
      // Datei ist inzwischen weg (anderer Hook): nichts zu tun.
    }
  }
}

/** Verarbeitet ein Ereignis. Wirft bei Fehlern; der Aufrufer fängt sie. */
export function processEvent(input, env, now = new Date()) {
  if (!isObject(input) || !matches(input.session_id, SESSION_ID)) return;
  if (input.agent_id !== undefined && !matches(input.agent_id, AGENT_ID)) return;
  const dir = resolveLobbyDir(env);
  if (dir === null || !ensureDir(dir)) return;
  const event = input.hook_event_name;
  if (event === 'SessionEnd') return removeSessionFiles(dir, input.session_id);
  if (event === 'SubagentStop') {
    if (input.agent_id === undefined) return;
    writeGrave(dir, input, now);
    return removeOldGraves(dir, now.getTime());
  }
  if (!WRITE_EVENTS.includes(event)) return;
  if (event === 'Notification' && !NOTIFICATIONS.includes(input.notification_type)) return;
  if (event === 'SessionStart') removeOldFiles(dir, now.getTime());
  const isMain = input.agent_id === undefined;
  // Marc hat geantwortet (oder neu gestartet): Merkdatei weg. Automatik-Eingaben lassen sie stehen.
  const clearsNeedsUser =
    isMain &&
    (event === 'SessionStart' ||
      event === 'Interrupt' ||
      (event === 'UserPromptSubmit' && !isAutomaticPrompt(input.prompt)));
  if (clearsNeedsUser) removeFile(dir, `needs-user-${input.session_id}.json`);
  // Grabstein vorhanden: späte Ereignisse dieses Agenten dürfen keine Datei mehr anlegen.
  if (!isMain && fs.existsSync(path.join(dir, `gone-${input.agent_id}.json`))) return;
  const content = JSON.stringify(buildRecord(input, event, now));
  if (Buffer.byteLength(content) > MAX_RECORD_BYTES) return;
  const name = isMain ? `session-${input.session_id}.json` : `agent-${input.agent_id}.json`;
  replaceFile(dir, name, content);
  if (event === 'Stop' && isMain) {
    // Ohne Hintergrund-Aufgaben immer Alarm; mit ihnen nur, wenn die Antwort mit einer Frage endet.
    const alarm =
      classifyBackgroundTasks(input.background_tasks) === null ||
      endsWithQuestion(input.last_assistant_message);
    if (alarm) writeNeedsUser(dir, input, now);
    removeOldGraves(dir, now.getTime());
  }
}

/** Liest stdin bis Ende, höchstens 64 KiB und 1 s; sonst null (Ereignis entfällt, D-1). */
export function readInput() {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), STDIN_TIMEOUT_MS);
    process.stdin.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_STDIN_BYTES) return finish(null);
      chunks.push(chunk);
    });
    process.stdin.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => finish(null));
  });
}

async function main() {
  process.on('uncaughtException', () => process.exit(0));
  try {
    const text = await readInput();
    if (text !== null) processEvent(JSON.parse(text), process.env);
  } catch {
    // Bewusst still: der Hook darf Claude Code nie stören (T-1).
  }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
