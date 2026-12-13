import type { AgentInfo } from './dashboard-types.js';
import {
  LOBBY_COMMAND_KINDS,
  LOBBY_BOARD_MAX_ENTRIES,
  LOBBY_BOARD_VERSION,
  LOBBY_ERRORS,
  LOBBY_HOOK_EVENTS,
  LOBBY_MARKERS,
  LOBBY_MAX_FUTURE_MS,
  LOBBY_MAX_RECORDS,
  LOBBY_MAX_WAITING_FOR,
  LOBBY_MAX_RECORD_AGE_MS,
  LOBBY_MAX_RECORD_BYTES,
  LOBBY_NOTIFICATIONS,
  LOBBY_RECORD_VERSION,
  LOBBY_SNAPSHOT_VERSION,
  LOBBY_STALE_ACTIVE_MS,
  LOBBY_STALE_FAILED_AGENT_MS,
  LOBBY_STALE_WAITING_MS,
  LOBBY_TOOLS,
  LOBBY_USAGE_MAX_AHEAD_MS,
  LOBBY_USAGE_VERSION,
  LOBBY_WAITING_ON,
  type LobbyActivity,
  type LobbyBoard,
  type LobbyBoardEntry,
  type LobbyMember,
  type LobbyMemberRecord,
  type LobbySnapshot,
  type LobbyState,
  type LobbyTool,
  type LobbyUsageRecord,
} from './lobby-types.js';

const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const AGENT_TYPE = /^[A-Za-z0-9:_-]{1,64}$/;
const BOARD_ID = /^[A-Za-z0-9_-]{1,24}$/; // LOBBY_BOARD_MAX_ID_CHARS
// Kurztext: Buchstaben, Ziffern, Leerzeichen und einfache Zeichensetzung; keine Steuerzeichen, keine <>.
const BOARD_TEXT = /^[\p{L}\p{N} .,:;!?()/'"+_#-]{1,60}$/u; // LOBBY_BOARD_MAX_TEXT_CHARS
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** Exakter Treffer in einer festen Liste: kein Trimmen, keine Schlüsselsuche in Objekten. */
function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && list.includes(value as T);
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 40 || !ISO_DATE.test(value)) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function isInWindow(time: number, now: Date): boolean {
  const age = now.getTime() - time;
  return age <= LOBBY_MAX_RECORD_AGE_MS && age >= -LOBBY_MAX_FUTURE_MS;
}

/** Optionale Felder; `null` heißt: vorhanden, aber ungültig → ganze Datei verwerfen. */
function parseOptionals(raw: Fields): Partial<LobbyMemberRecord> | null {
  const out: Partial<LobbyMemberRecord> = {};
  if (raw['agentId'] !== undefined) {
    if (!matches(raw['agentId'], AGENT_ID)) return null;
    out.agentId = raw['agentId'];
  }
  // Leerer Agentenname wird weggelassen (ADR); alles andere muss dem Muster entsprechen.
  if (raw['agentType'] !== undefined && raw['agentType'] !== '') {
    // 'moderator' ist für die Hauptsession reserviert und würde sonst den Moderator ausblenden.
    if (!matches(raw['agentType'], AGENT_TYPE) || raw['agentType'] === 'moderator') return null;
    out.agentType = raw['agentType'];
  }
  if (raw['tool'] !== undefined) {
    if (!oneOf(LOBBY_TOOLS, raw['tool'])) return null;
    out.tool = raw['tool'];
  }
  if (raw['commandKind'] !== undefined) {
    if (!oneOf(LOBBY_COMMAND_KINDS, raw['commandKind'])) return null;
    out.commandKind = raw['commandKind'];
  }
  if (raw['notification'] !== undefined) {
    if (!oneOf(LOBBY_NOTIFICATIONS, raw['notification'])) return null;
    out.notification = raw['notification'];
  }
  if (raw['error'] !== undefined) {
    // Unbekannte Fehlerarten verwerfen nicht die Datei, sie werden 'unknown'.
    out.error = oneOf(LOBBY_ERRORS, raw['error']) ? raw['error'] : 'unknown';
  }
  if (raw['waitingOn'] !== undefined) {
    if (!oneOf(LOBBY_WAITING_ON, raw['waitingOn'])) return null;
    out.waitingOn = raw['waitingOn'];
  }
  if (raw['marker'] !== undefined) {
    if (!oneOf(LOBBY_MARKERS, raw['marker'])) return null;
    out.marker = raw['marker'];
  }
  return out;
}

/** Widersprüchliche Kombinationen aus Ereignis, Marker, agentId und waitingOn (ADR 0009). */
function isConsistent(event: string, o: Partial<LobbyMemberRecord>): boolean {
  if (event === 'SubagentStop') return o.marker === 'agent-gone' && o.agentId !== undefined;
  if (o.marker === 'agent-gone') return false;
  return o.waitingOn === undefined || event === 'Stop';
}

/** Prüft den Inhalt einer Zustandsdatei (Typ, Größe, Format); ungültig → null. Zusatzfelder entfallen. */
export function parseLobbyMemberRecord(text: string, now: Date): LobbyMemberRecord | null {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > LOBBY_MAX_RECORD_BYTES) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isFields(raw) || raw['v'] !== LOBBY_RECORD_VERSION) return null;
  const time = parseTime(raw['ts']);
  if (time === null || !isInWindow(time, now)) return null;
  const event = raw['event'];
  if (!oneOf(LOBBY_HOOK_EVENTS, event) || !matches(raw['sessionId'], SESSION_ID)) return null;
  const optionals = parseOptionals(raw);
  if (optionals === null) return null;
  // Eine Notification ohne bekannten Typ hat keine Bedeutung für die Anzeige.
  if (event === 'Notification' && optionals.notification === undefined) return null;
  if (!isConsistent(event, optionals)) return null;
  return {
    v: LOBBY_RECORD_VERSION,
    ts: raw['ts'] as string,
    event,
    sessionId: raw['sessionId'],
    ...optionals,
  };
}

/** Zustandstabelle der ADR: Zustand allein aus dem letzten Ereignis. */
export function deriveLobbyState(record: LobbyMemberRecord): LobbyState {
  switch (record.event) {
    case 'SessionStart':
    case 'Stop':
    case 'StopFailure':
    case 'Interrupt':
    case 'SubagentStop':
      return 'paused';
    case 'PreToolUse':
      return record.tool === 'AskUserQuestion' ? 'question' : 'working';
    case 'PermissionRequest':
      return 'permission';
    case 'Notification':
      return record.notification === 'permission_prompt' ? 'permission' : 'question';
    case 'UserPromptSubmit':
    case 'SubagentStart':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return 'thinking';
  }
}

const TOOL_ACTIVITY: ReadonlyMap<LobbyTool, LobbyActivity> = new Map([
  ['Edit', 'writing-code'],
  ['Write', 'writing-code'],
  ['NotebookEdit', 'writing-code'],
  ['Read', 'reading'],
  ['Grep', 'reading'],
  ['Glob', 'reading'],
  ['WebSearch', 'researching'],
  ['WebFetch', 'researching'],
  ['Agent', 'delegating'],
  ['mcp', 'using-tool'],
]);

const AGENT_TYPE_ACTIVITY: ReadonlyMap<string, LobbyActivity> = new Map([
  ['security', 'analyzing-security'],
  ['architect', 'designing'],
]);

function toolActivity(record: LobbyMemberRecord): LobbyActivity {
  if (record.tool === 'Bash' || record.tool === 'PowerShell') {
    return record.commandKind === 'test' ? 'testing' : 'running-command';
  }
  return (record.tool === undefined ? undefined : TOOL_ACTIVITY.get(record.tool)) ?? 'working';
}

/** Kategorieregeln der ADR, die erste passende gewinnt. */
export function deriveLobbyActivity(record: LobbyMemberRecord): LobbyActivity {
  const state = deriveLobbyState(record);
  if (state === 'permission') return 'needs-you';
  if (state === 'question') return 'has-question';
  if (record.event === 'StopFailure') return 'error';
  if (record.event === 'Stop' && record.waitingOn === 'checks') return 'waiting-for-checks';
  if (state === 'paused') return 'waiting';
  const byType =
    record.agentType === undefined ? undefined : AGENT_TYPE_ACTIVITY.get(record.agentType);
  if (byType !== undefined) return byType;
  return state === 'working' ? toolActivity(record) : 'thinking';
}

interface Entry {
  record: LobbyMemberRecord;
  key: string;
  time: number;
  state: LobbyState;
}

function keyOf(record: LobbyMemberRecord): string {
  return record.agentId === undefined ? `session:${record.sessionId}` : `agent:${record.agentId}`;
}

function isStale(entry: Entry, now: number): boolean {
  const failedAgent = entry.record.event === 'StopFailure' && entry.record.agentId !== undefined;
  const limit = failedAgent
    ? LOBBY_STALE_FAILED_AGENT_MS
    : entry.state === 'working' || entry.state === 'thinking'
      ? LOBBY_STALE_ACTIVE_MS
      : LOBBY_STALE_WAITING_MS;
  return now - entry.time > limit;
}

const STATE_ORDER: Record<LobbyState, number> = {
  permission: 0,
  question: 1,
  working: 2,
  thinking: 3,
  paused: 4,
};

function isUsable(record: LobbyMemberRecord, now: Date): number | null {
  const time = parseTime(record.ts);
  return time !== null && isInWindow(time, now) ? time : null;
}

function parseBoardEntry(raw: unknown): LobbyBoardEntry | null {
  if (!isFields(raw) || !matches(raw['id'], BOARD_ID) || !matches(raw['text'], BOARD_TEXT)) {
    return null;
  }
  const time = parseTime(raw['ts']);
  if (time === null) return null;
  return { id: raw['id'], text: raw['text'], ts: raw['ts'] as string };
}

/** Prüft den Inhalt einer Board-Datei (Typ, Größe, Format, eindeutige IDs); ungültig → null. */
export function parseLobbyBoard(text: string): LobbyBoard | null {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > LOBBY_MAX_RECORD_BYTES) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isFields(raw) ||
    raw['v'] !== LOBBY_BOARD_VERSION ||
    !matches(raw['sessionId'], SESSION_ID)
  ) {
    return null;
  }
  const list = raw['entries'];
  if (!Array.isArray(list) || list.length > LOBBY_BOARD_MAX_ENTRIES) return null;
  const entries: LobbyBoardEntry[] = [];
  for (const item of list as unknown[]) {
    const entry = parseBoardEntry(item);
    if (entry === null || entries.some((e) => e.id === entry.id)) return null;
    entries.push(entry);
  }
  return { v: LOBBY_BOARD_VERSION, sessionId: raw['sessionId'], entries };
}

/** Sitzung → IDs der offenen Board-Einträge (nicht älter als LOBBY_STALE_WAITING_MS). */
function openQuestions(boards: readonly LobbyBoard[], now: Date): Map<string, string[]> {
  const open = new Map<string, string[]>();
  for (const board of boards) {
    const ids = board.entries
      .filter((entry) => {
        const age = now.getTime() - Date.parse(entry.ts);
        return age <= LOBBY_STALE_WAITING_MS && age >= -LOBBY_MAX_FUTURE_MS;
      })
      .map((entry) => entry.id);
    if (ids.length > 0) open.set(board.sessionId, ids);
  }
  return open;
}

/** Agenten mit Grabstein: nie anzeigen, unabhängig von Zeitstempeln. */
function goneAgents(records: readonly LobbyMemberRecord[], now: Date): Set<string> {
  const gone = new Set<string>();
  for (const record of records) {
    if (record.marker === 'agent-gone' && record.agentId !== undefined && isUsable(record, now)) {
      gone.add(record.agentId);
    }
  }
  return gone;
}

/** Frische, nicht verwaiste Zustandseinträge (ohne Marker, ohne Grabstein-Agenten); je Mitglied gewinnt der neueste. */
function liveEntries(records: readonly LobbyMemberRecord[], now: Date): Entry[] {
  const gone = goneAgents(records, now);
  const newest = new Map<string, Entry>();
  for (const record of records) {
    if (record.marker !== undefined || record.event === 'SubagentStop') continue;
    if (record.agentId !== undefined && gone.has(record.agentId)) continue;
    const time = isUsable(record, now);
    if (time === null) continue;
    const key = keyOf(record);
    const known = newest.get(key);
    if (known === undefined || known.time < time) {
      newest.set(key, { record, key, time, state: deriveLobbyState(record) });
    }
  }
  const live = [...newest.values()].filter((entry) => !isStale(entry, now.getTime()));
  const sessions = new Set(
    live.filter((e) => e.record.agentId === undefined).map((e) => e.record.sessionId),
  );
  return live.filter((e) => e.record.agentId === undefined || sessions.has(e.record.sessionId));
}

function agentNameOf(record: LobbyMemberRecord): string {
  return record.agentId === undefined ? 'moderator' : (record.agentType ?? 'agent');
}

/** Namen der laufenden (arbeitenden/denkenden) Unter-Agenten genau dieser Sitzung, dedupliziert. */
function runningAgentNames(entries: readonly Entry[], sessionId: string): string[] {
  const names = new Set<string>();
  for (const e of [...entries].sort(compareAge)) {
    const running = e.state === 'working' || e.state === 'thinking';
    if (e.record.agentId !== undefined && e.record.sessionId === sessionId && running) {
      names.add(agentNameOf(e.record));
    }
  }
  return [...names].slice(0, LOBBY_MAX_WAITING_FOR);
}

function compareAge(a: Entry, b: Entry): number {
  return a.time - b.time || a.key.localeCompare(b.key);
}

function isCurrentUsage(usage: LobbyUsageRecord, now: Date): boolean {
  const resetMs = usage.resetsAt * 1000;
  return resetMs > now.getTime() && resetMs <= now.getTime() + LOBBY_USAGE_MAX_AHEAD_MS;
}

/** Prüft usage-5h.json streng (genau drei Felder) und verwirft veraltete oder unplausible Werte. */
export function parseLobbyUsage(text: string, now: Date): LobbyUsageRecord | null {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > LOBBY_MAX_RECORD_BYTES) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isFields(raw) || Object.keys(raw).length !== 3 || raw['v'] !== LOBBY_USAGE_VERSION) {
    return null;
  }
  const { fiveHourPercent, resetsAt } = raw;
  if (
    typeof fiveHourPercent !== 'number' ||
    !Number.isInteger(fiveHourPercent) ||
    fiveHourPercent < 0 ||
    fiveHourPercent > 100 ||
    typeof resetsAt !== 'number' ||
    !Number.isSafeInteger(resetsAt)
  ) {
    return null;
  }
  const record: LobbyUsageRecord = { v: LOBBY_USAGE_VERSION, fiveHourPercent, resetsAt };
  return isCurrentUsage(record, now) ? record : null;
}

/** Reine Funktion: gültige Zustandsdateien + Fragen-Boards + Agentenliste + Uhrzeit → Snapshot. */
export function buildLobbySnapshot(
  records: readonly LobbyMemberRecord[],
  agents: readonly AgentInfo[],
  now: Date,
  usage?: LobbyUsageRecord | null,
  boards: readonly LobbyBoard[] = [],
): LobbySnapshot {
  const entries = liveEntries(records, now);
  const needy = openQuestions(boards, now);
  const errors: LobbySnapshot['errors'] = [];
  if (entries.length > LOBBY_MAX_RECORDS) {
    // Die neuesten behalten.
    entries.sort((a, b) => compareAge(b, a));
    entries.length = LOBBY_MAX_RECORDS;
    errors.push({
      source: 'activity',
      message: 'Zu viele aktive Mitglieder, der Rest wird ausgeblendet',
    });
  }
  // Nummerierung nach Alter, damit "n8n 1" stabil das älteste Mitglied bleibt.
  entries.sort(compareAge);
  const seen = new Map<string, number>();
  const members = entries.map((entry) => {
    const agentName = agentNameOf(entry.record);
    const instance = (seen.get(agentName) ?? 0) + 1;
    seen.set(agentName, instance);
    const member: LobbyMember = {
      key: entry.key,
      role: entry.record.agentId === undefined ? 'moderator' : 'subagent',
      agentName,
      instance,
      state: entry.state,
      activity: deriveLobbyActivity(entry.record),
      since: new Date(entry.time).toISOString(),
    };
    if (
      member.role === 'moderator' &&
      (member.activity === 'waiting' || member.activity === 'waiting-for-checks')
    ) {
      const waitingFor = runningAgentNames(entries, entry.record.sessionId);
      if (needy.has(entry.record.sessionId)) {
        // Alarm steht: einfaches "wartet" hat Vorrang vor "wartet auf Agenten/Prüfungen".
        member.activity = 'waiting';
      } else if (waitingFor.length > 0) {
        member.activity = 'waiting-for-agents';
        member.waitingFor = waitingFor;
      }
    }
    const questionIds = member.role === 'moderator' ? needy.get(entry.record.sessionId) : undefined;
    if (questionIds !== undefined) {
      member.needsUser = true;
      member.questionIds = questionIds;
    }
    return { entry, member };
  });
  members.sort(
    (a, b) =>
      STATE_ORDER[a.entry.state] - STATE_ORDER[b.entry.state] || compareAge(a.entry, b.entry),
  );

  const busy = new Set(members.map(({ member }) => member.agentName));
  const idle = agents
    .filter((a) => !busy.has(a.name))
    .slice(0, LOBBY_MAX_RECORDS)
    .map((a) => (a.color === undefined ? { name: a.name } : { name: a.name, color: a.color }));

  const snapshot: LobbySnapshot = {
    version: LOBBY_SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    active: members.map(({ member }) => member),
    idle,
    errors,
  };
  if (usage != null && isCurrentUsage(usage, now)) {
    snapshot.usage = {
      fiveHourPercent: usage.fiveHourPercent,
      resetsAt: new Date(usage.resetsAt * 1000).toISOString(),
    };
  }
  return snapshot;
}
