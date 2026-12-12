import type { AgentInfo } from './dashboard-types.js';
import { containsUnsafeText } from './github.js';
import {
  LOBBY_EVENT_VERSION,
  LOBBY_HOOK_EVENTS,
  LOBBY_MAX_DESCRIPTION_LENGTH,
  LOBBY_MAX_EVENT_AGE_MS,
  LOBBY_MAX_FUTURE_MS,
  LOBBY_MAX_LINE_BYTES,
  LOBBY_MAX_MEMBERS,
  LOBBY_MAX_OPEN_TASKS,
  LOBBY_SNAPSHOT_VERSION,
  LOBBY_STALE_ACTIVE_MS,
  LOBBY_STALE_WAITING_MS,
  type LobbyEvent,
  type LobbyHookEvent,
  type LobbyMember,
  type LobbySnapshot,
  type LobbyState,
} from './lobby-types.js';

const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const AGENT_TYPE = /^[A-Za-z0-9:_-]{1,64}$/;
const TOOL = /^[A-Za-z0-9_-]{1,96}$/;
const ERROR_VALUE = /^[a-z0-9_]{1,40}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const NOTIFICATIONS: readonly string[] = [
  'permission_prompt',
  'idle_prompt',
  'elicitation_dialog',
  'agent_needs_input',
];
const HOOK_EVENTS: readonly string[] = LOBBY_HOOK_EVENTS;

type Fields = Record<string, unknown>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 40 || !ISO_DATE.test(value)) {
    return null;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function isValidDescription(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    Array.from(value).length <= LOBBY_MAX_DESCRIPTION_LENGTH &&
    !containsUnsafeText(value)
  );
}

function isFresh(time: number, now: Date): boolean {
  const age = now.getTime() - time;
  return age <= LOBBY_MAX_EVENT_AGE_MS && age >= -LOBBY_MAX_FUTURE_MS;
}

/** Optionale Felder; `null` heißt: vorhanden, aber ungültig → ganze Zeile verwerfen. */
function parseOptionals(raw: Fields): Partial<LobbyEvent> | null {
  const out: Partial<LobbyEvent> = {};
  if (raw['agentId'] !== undefined) {
    if (!matches(raw['agentId'], AGENT_ID)) return null;
    out.agentId = raw['agentId'];
  }
  // Leerer Agentenname wird weggelassen (ADR); alles andere muss dem Muster entsprechen.
  if (raw['agentType'] !== undefined && raw['agentType'] !== '') {
    if (!matches(raw['agentType'], AGENT_TYPE)) return null;
    out.agentType = raw['agentType'];
  }
  if (raw['tool'] !== undefined) {
    if (!matches(raw['tool'], TOOL)) return null;
    out.tool = raw['tool'];
  }
  if (typeof raw['notification'] === 'string' && NOTIFICATIONS.includes(raw['notification'])) {
    out.notification = raw['notification'];
  }
  if (matches(raw['error'], ERROR_VALUE)) {
    out.error = raw['error'];
  }
  if (raw['task'] !== undefined) {
    const task = raw['task'];
    if (!isRecord(task) || !matches(task['agentType'], AGENT_TYPE)) return null;
    if (!isValidDescription(task['description'])) return null;
    out.task = { agentType: task['agentType'], description: task['description'] };
  }
  return out;
}

/** Prüft eine Zeile (Typ, Größe, Format); ungültig → null. Unbekannte Zusatzfelder entfallen. */
export function parseLobbyEvent(line: string, now: Date): LobbyEvent | null {
  if (typeof line !== 'string' || new TextEncoder().encode(line).length > LOBBY_MAX_LINE_BYTES) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw['v'] !== LOBBY_EVENT_VERSION) return null;
  const time = parseTime(raw['ts']);
  const event = raw['event'];
  if (time === null || !isFresh(time, now)) return null;
  if (typeof event !== 'string' || !HOOK_EVENTS.includes(event)) return null;
  if (!matches(raw['sessionId'], SESSION_ID)) return null;
  const optionals = parseOptionals(raw);
  if (optionals === null) return null;
  return {
    v: LOBBY_EVENT_VERSION,
    ts: raw['ts'] as string,
    event: event as LobbyHookEvent,
    sessionId: raw['sessionId'],
    ...optionals,
  };
}

const TOOL_ACTIVITY: Record<string, string> = {
  Bash: 'führt Befehl aus',
  PowerShell: 'führt Befehl aus',
  Edit: 'schreibt Code',
  Write: 'schreibt Code',
  NotebookEdit: 'schreibt Code',
  Read: 'liest Code',
  Grep: 'liest Code',
  Glob: 'liest Code',
  WebSearch: 'recherchiert',
  WebFetch: 'recherchiert',
};

const TOOL_CATEGORY: Record<string, string> = {
  Bash: 'Befehl',
  PowerShell: 'Befehl',
  Edit: 'Schreiben',
  Write: 'Schreiben',
  NotebookEdit: 'Schreiben',
  Read: 'Lesen',
  Grep: 'Lesen',
  Glob: 'Lesen',
  WebSearch: 'Web',
  WebFetch: 'Web',
  Agent: 'Agent',
};

const WAITING_TEXT = 'wartet auf dich';
const THINKING_TEXT = 'denkt nach';
const QUESTION_TEXT = 'hat eine Rückfrage';

function lookup(table: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function toolActivity(event: LobbyEvent): string {
  const tool = event.tool ?? '';
  if (tool === 'Agent') {
    const target = event.task?.agentType ?? event.agentType;
    return target === undefined ? 'beauftragt einen Agenten' : `beauftragt ${target}`;
  }
  if (tool.startsWith('mcp__')) return 'nutzt Werkzeug';
  return lookup(TOOL_ACTIVITY, tool) ?? 'arbeitet';
}

function permissionActivity(tool: string | undefined): string {
  const category =
    tool === undefined
      ? undefined
      : tool.startsWith('mcp__')
        ? 'Werkzeug'
        : lookup(TOOL_CATEGORY, tool);
  return category === undefined ? 'braucht Erlaubnis' : `braucht Erlaubnis: ${category}`;
}

interface Tracked {
  key: string;
  role: LobbyMember['role'];
  agentName: string;
  state: LobbyState;
  activity: string;
  since: number;
  lastEventAt: number;
  order: number;
}

interface Session {
  main: Tracked | null;
  subagents: Map<string, Tracked>;
  stopped: Set<string>;
  tasks: { agentType: string; description: string }[];
}

class Reducer {
  private sessions = new Map<string, Session>();
  private counter = 0;

  apply(event: LobbyEvent, time: number): void {
    if (event.event === 'SessionEnd') {
      this.sessions.delete(event.sessionId);
      return;
    }
    const session = this.sessionFor(event.sessionId);
    if (event.event === 'SubagentStart') {
      this.startSubagent(session, event, time);
      return;
    }
    if (event.event === 'SubagentStop') {
      this.stopSubagent(session, event);
      return;
    }
    if (event.event === 'PreToolUse' && event.tool === 'Agent' && event.task) {
      session.tasks.push(event.task);
      if (session.tasks.length > LOBBY_MAX_OPEN_TASKS) session.tasks.shift();
    }
    const actor = this.actorFor(session, event, time);
    if (actor === null) return;
    actor.lastEventAt = Math.max(actor.lastEventAt, time);
    this.transition(actor, event, time);
  }

  members(): { session: Session; tracked: Tracked }[] {
    const out: { session: Session; tracked: Tracked }[] = [];
    for (const session of this.sessions.values()) {
      if (session.main) out.push({ session, tracked: session.main });
      for (const sub of session.subagents.values()) out.push({ session, tracked: sub });
    }
    return out;
  }

  /** Entfernt verwaiste Mitglieder; eine Hauptsitzung lebt, solange ein Subagent Ereignisse liefert. */
  prune(now: number): void {
    for (const [id, session] of this.sessions) {
      for (const [agentId, sub] of session.subagents) {
        if (isStale(sub, now)) session.subagents.delete(agentId);
      }
      if (session.main) {
        const last = Math.max(
          session.main.lastEventAt,
          ...Array.from(session.subagents.values(), (s) => s.lastEventAt),
        );
        if (isStale({ ...session.main, lastEventAt: last }, now)) {
          this.sessions.delete(id);
        }
      } else if (session.subagents.size === 0) {
        this.sessions.delete(id);
      }
    }
  }

  private sessionFor(id: string): Session {
    let session = this.sessions.get(id);
    if (!session) {
      session = { main: null, subagents: new Map(), stopped: new Set(), tasks: [] };
      this.sessions.set(id, session);
    }
    return session;
  }

  private create(
    key: string,
    role: Tracked['role'],
    agentName: string,
    time: number,
    state: LobbyState,
    activity: string,
  ): Tracked {
    this.counter += 1;
    return {
      key,
      role,
      agentName,
      state,
      activity,
      since: time,
      lastEventAt: time,
      order: this.counter,
    };
  }

  private mainFor(session: Session, sessionId: string, time: number): Tracked {
    session.main ??= this.create(
      `session:${sessionId}`,
      'moderator',
      'moderator',
      time,
      'paused',
      WAITING_TEXT,
    );
    return session.main;
  }

  private actorFor(session: Session, event: LobbyEvent, time: number): Tracked | null {
    const mainOnly: LobbyHookEvent[] = [
      'SessionStart',
      'UserPromptSubmit',
      'Stop',
      'StopFailure',
      'Interrupt',
    ];
    if (event.agentId === undefined || mainOnly.includes(event.event)) {
      return this.mainFor(session, event.sessionId, time);
    }
    if (session.stopped.has(event.agentId)) return null;
    let sub = session.subagents.get(event.agentId);
    if (!sub) {
      sub = this.create(
        `agent:${event.agentId}`,
        'subagent',
        event.agentType ?? 'agent',
        time,
        'thinking',
        THINKING_TEXT,
      );
      session.subagents.set(event.agentId, sub);
    }
    return sub;
  }

  private startSubagent(session: Session, event: LobbyEvent, time: number): void {
    const id = event.agentId;
    if (id === undefined || session.stopped.has(id)) return;
    const existing = session.subagents.get(id);
    if (existing) {
      existing.lastEventAt = Math.max(existing.lastEventAt, time);
      return;
    }
    const type = event.agentType ?? 'agent';
    const index = session.tasks.findIndex((task) => task.agentType === type);
    const task = index >= 0 ? session.tasks.splice(index, 1)[0] : undefined;
    session.subagents.set(
      id,
      this.create(
        `agent:${id}`,
        'subagent',
        type,
        time,
        'thinking',
        task?.description ?? THINKING_TEXT,
      ),
    );
  }

  private stopSubagent(session: Session, event: LobbyEvent): void {
    if (event.agentId === undefined) return;
    session.subagents.delete(event.agentId);
    session.stopped.add(event.agentId);
  }

  private transition(actor: Tracked, event: LobbyEvent, time: number): void {
    const next = nextState(actor, event);
    if (next === null) return;
    if (actor.state !== next.state) actor.since = time;
    actor.state = next.state;
    actor.activity = next.activity;
  }
}

interface Next {
  state: LobbyState;
  activity: string;
}

/** Zustandstabelle der ADR; `null` = Zustand bleibt unverändert. */
function nextState(actor: Tracked, event: LobbyEvent): Next | null {
  switch (event.event) {
    case 'SessionStart':
    case 'Stop':
    case 'Interrupt':
      return { state: 'paused', activity: WAITING_TEXT };
    case 'StopFailure':
      return {
        state: 'paused',
        activity: event.error === undefined ? 'Fehler' : `Fehler: ${event.error}`,
      };
    case 'UserPromptSubmit':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return { state: 'thinking', activity: THINKING_TEXT };
    case 'PreToolUse':
      return event.tool === 'AskUserQuestion'
        ? { state: 'question', activity: QUESTION_TEXT }
        : { state: 'working', activity: toolActivity(event) };
    case 'PermissionRequest':
      return { state: 'permission', activity: permissionActivity(event.tool) };
    case 'Notification':
      return notificationState(actor, event);
    default:
      return null;
  }
}

function notificationState(actor: Tracked, event: LobbyEvent): Next | null {
  if (event.notification === 'permission_prompt' && actor.state !== 'permission') {
    return { state: 'permission', activity: permissionActivity(undefined) };
  }
  if (event.notification === 'elicitation_dialog' || event.notification === 'agent_needs_input') {
    return { state: 'question', activity: QUESTION_TEXT };
  }
  return null;
}

function isStale(member: Tracked, now: number): boolean {
  const limit =
    member.state === 'working' || member.state === 'thinking'
      ? LOBBY_STALE_ACTIVE_MS
      : LOBBY_STALE_WAITING_MS;
  return now - member.lastEventAt > limit;
}

const STATE_ORDER: Record<LobbyState, number> = {
  permission: 0,
  question: 1,
  working: 2,
  thinking: 3,
  paused: 4,
};

/** Reine Funktion: Ereignisse + Agentenliste + Uhrzeit → Snapshot. Reihenfolge der Eingabe egal. */
export function buildLobbySnapshot(
  events: readonly LobbyEvent[],
  agents: readonly AgentInfo[],
  now: Date,
): LobbySnapshot {
  const timed: { event: LobbyEvent; time: number }[] = [];
  for (const event of events) {
    const time = parseTime(event.ts);
    if (time !== null && isFresh(time, now)) timed.push({ event, time });
  }
  // Array.prototype.sort ist stabil: gleiche Zeit behält die Dateireihenfolge.
  timed.sort((a, b) => a.time - b.time);

  const reducer = new Reducer();
  for (const { event, time } of timed) reducer.apply(event, time);
  reducer.prune(now.getTime());

  const all = reducer.members().map(({ tracked }) => tracked);
  all.sort((a, b) => a.order - b.order);
  const seen = new Map<string, number>();
  const numbered: LobbyMember[] = all.map((m) => {
    const instance = (seen.get(m.agentName) ?? 0) + 1;
    seen.set(m.agentName, instance);
    return {
      key: m.key,
      role: m.role,
      agentName: m.agentName,
      instance,
      state: m.state,
      activity: m.activity,
      since: new Date(m.since).toISOString(),
    };
  });
  numbered.sort(
    (a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.since.localeCompare(b.since),
  );

  const errors: LobbySnapshot['errors'] = [];
  if (numbered.length > LOBBY_MAX_MEMBERS) {
    numbered.length = LOBBY_MAX_MEMBERS;
    errors.push({
      source: 'activity',
      message: 'Zu viele aktive Mitglieder, der Rest wird ausgeblendet',
    });
  }
  const busy = new Set(numbered.map((m) => m.agentName));
  const idle = agents
    .filter((a) => !busy.has(a.name))
    .slice(0, LOBBY_MAX_MEMBERS)
    .map((a) => (a.color === undefined ? { name: a.name } : { name: a.name, color: a.color }));

  return {
    version: LOBBY_SNAPSHOT_VERSION,
    generatedAt: now.toISOString(),
    active: numbered,
    idle,
    errors,
  };
}
