import {
  AGENT_COLORS,
  LOBBY_ACTIVITIES,
  LOBBY_BOARD_MAX_ENTRIES,
  LOBBY_MAX_RECORDS,
  LOBBY_MAX_WAITING_FOR,
  LOBBY_SNAPSHOT_VERSION,
  type LobbyMember,
  type LobbyUsage,
} from '@cc-setup/shared';

/** Antworten über 64 KiB werden verworfen (T-4). */
export const MAX_RESPONSE_BYTES = 64 * 1024;

/** Was die Oberfläche braucht: ohne `generatedAt` (Vergleich) und ohne Fehlerliste. */
export interface LobbyView {
  active: LobbyMember[];
  idle: string[];
  /** Nur bei gültigem Wert; ein ungültiges Feld wird verworfen, nicht der Snapshot. */
  usage?: LobbyUsage;
}

const KEY = /^(?:session|agent):[A-Za-z0-9_-]{1,64}$/;
const QUESTION_ID = /^[A-Za-z0-9_-]{1,24}$/;
const NAME = /^[A-Za-z0-9:_-]{1,64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const STATES = ['working', 'thinking', 'permission', 'question', 'paused'] as const;
const ROLES = ['moderator', 'subagent'] as const;
const MAX_INSTANCE = 1000;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exakter Treffer in einer festen Liste: kein Trimmen, keine Schlüsselsuche in Objekten. */
function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && list.includes(value as T);
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** `waitingFor` gehört genau zu `waiting-for-agents`: 1 bis 5 Agentennamen, ohne Duplikate. */
function parseWaitingFor(raw: unknown, activity: string): string[] | null | undefined {
  if (raw === undefined) return activity === 'waiting-for-agents' ? null : undefined;
  if (activity !== 'waiting-for-agents') return null;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LOBBY_MAX_WAITING_FOR) return null;
  const names = raw as unknown[];
  if (!names.every((n) => matches(n, NAME) && n !== 'moderator')) return null;
  return new Set(names).size === names.length ? (names as string[]) : null;
}

/** `questionIds` gehört genau zu `needsUser`: 1 bis 5 IDs, ohne Duplikate. */
function parseQuestionIds(raw: unknown, needsUser: boolean): string[] | null | undefined {
  if (raw === undefined) return needsUser ? null : undefined;
  if (!needsUser || !Array.isArray(raw)) return null;
  if (raw.length < 1 || raw.length > LOBBY_BOARD_MAX_ENTRIES) return null;
  const ids = raw as unknown[];
  if (!ids.every((id) => matches(id, QUESTION_ID))) return null;
  return new Set(ids).size === ids.length ? ids : null;
}

function parseMember(raw: unknown): LobbyMember | null {
  if (!isFields(raw)) return null;
  const { key, role, agentName, instance, state, activity, since } = raw;
  if (
    !matches(key, KEY) ||
    !oneOf(ROLES, role) ||
    !matches(agentName, NAME) ||
    typeof instance !== 'number' ||
    !Number.isInteger(instance) ||
    instance < 1 ||
    instance > MAX_INSTANCE ||
    !oneOf(STATES, state) ||
    !oneOf(LOBBY_ACTIVITIES, activity) ||
    !matches(since, ISO_DATE)
  ) {
    return null;
  }
  // Der Moderator nur über Rolle und exakten Namen, nie über Präfix oder Schreibweise.
  if ((role === 'moderator') !== (agentName === 'moderator')) return null;
  const waitingFor = parseWaitingFor(raw['waitingFor'], activity);
  if (waitingFor === null) return null;
  const needsUser = raw['needsUser'];
  if (needsUser !== undefined && needsUser !== true) return null;
  const questionIds = parseQuestionIds(raw['questionIds'], needsUser === true);
  if (questionIds === null) return null;
  const base = { key, role, agentName, instance, state, activity, since };
  const withWaiting = waitingFor === undefined ? base : { ...base, waitingFor };
  if (needsUser !== true || questionIds === undefined) return withWaiting;
  return { ...withWaiting, needsUser, questionIds };
}

function parseIdleName(raw: unknown): string | null {
  if (!isFields(raw) || !matches(raw['name'], NAME)) return null;
  // Die Farbe wird nur gegen die feste Liste geprüft; angezeigt wird sie nicht (T-4).
  if (raw['color'] !== undefined && !oneOf(AGENT_COLORS, raw['color'])) return null;
  return raw['name'];
}

/** Optionales Feld: nur gültige Werte durchlassen, sonst weglassen (keine Zusatzfelder). */
function parseUsage(raw: unknown): LobbyUsage | undefined {
  if (!isFields(raw)) return undefined;
  const { fiveHourPercent, resetsAt } = raw;
  if (
    typeof fiveHourPercent !== 'number' ||
    !Number.isInteger(fiveHourPercent) ||
    fiveHourPercent < 0 ||
    fiveHourPercent > 100 ||
    !matches(resetsAt, ISO_DATE) ||
    Number.isNaN(Date.parse(resetsAt))
  ) {
    return undefined;
  }
  return { fiveHourPercent, resetsAt };
}

function parseList<T>(raw: unknown, parseItem: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw) || raw.length > LOBBY_MAX_RECORDS) return null;
  const out: T[] = [];
  for (const item of raw as unknown[]) {
    const parsed = parseItem(item);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

/** Prüft die Antwort von GET /api/lobby streng (T-4); ungültig → null. */
export function parseLobbyResponse(text: string): LobbyView | null {
  if (new TextEncoder().encode(text).length > MAX_RESPONSE_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isFields(raw) || raw['version'] !== LOBBY_SNAPSHOT_VERSION) return null;
  if (!matches(raw['generatedAt'], ISO_DATE) || !Array.isArray(raw['errors'])) return null;
  if (!(raw['errors'] as unknown[]).every(isFields)) return null;
  const active = parseList(raw['active'], parseMember);
  const idle = parseList(raw['idle'], parseIdleName);
  if (active === null || idle === null) return null;
  const usage = parseUsage(raw['usage']);
  return usage === undefined ? { active, idle } : { active, idle, usage };
}
