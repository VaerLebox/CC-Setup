import type { SourceError } from './dashboard-types.js';

/** Version des Formats der Zustandsdateien; bei inkompatiblen Änderungen erhöhen. */
export const LOBBY_RECORD_VERSION = 1;

/**
 * SessionEnd löscht die Datei und taucht darin nie auf. `SubagentStop` kommt nur in Grabsteinen
 * vor (`marker: 'agent-gone'`, ADR 0009).
 */
export const LOBBY_HOOK_EVENTS = [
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
  'SubagentStop',
] as const;
export type LobbyHookEvent = (typeof LOBBY_HOOK_EVENTS)[number];

/** Feste Werkzeugarten; der Hook bildet `mcp__*` auf 'mcp' und Unbekanntes auf 'other' ab. */
export const LOBBY_TOOLS = [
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
  'mcp',
  'other',
] as const;
export type LobbyTool = (typeof LOBBY_TOOLS)[number];

export const LOBBY_COMMAND_KINDS = ['test', 'other'] as const;
export type LobbyCommandKind = (typeof LOBBY_COMMAND_KINDS)[number];

export const LOBBY_NOTIFICATIONS = [
  'permission_prompt',
  'elicitation_dialog',
  'agent_needs_input',
] as const;
export type LobbyNotification = (typeof LOBBY_NOTIFICATIONS)[number];

/** Fehlerarten laut Hook-Doku (StopFailure); alles andere wird zu 'unknown'. */
export const LOBBY_ERRORS = [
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
  'unknown',
] as const;
export type LobbyError = (typeof LOBBY_ERRORS)[number];

/** Worauf der Moderator nach einem `Stop` noch wartet (aus `background_tasks` des Hooks). */
export const LOBBY_WAITING_ON = ['agents', 'checks'] as const;
export type LobbyWaitingOn = (typeof LOBBY_WAITING_ON)[number];

/** Grabstein-Datensatz statt Zustand: 'agent-gone' (SubagentStop). */
export const LOBBY_MARKERS = ['agent-gone'] as const;
export type LobbyMarker = (typeof LOBBY_MARKERS)[number];

/**
 * Inhalt genau einer Zustandsdatei (vom Hook überschrieben, vom Dienst validiert).
 * Nur das letzte Ereignis des Mitglieds, kein Verlauf, kein freier Text.
 */
export interface LobbyMemberRecord {
  v: typeof LOBBY_RECORD_VERSION;
  /** ISO 8601, Zeit des letzten Ereignisses */
  ts: string;
  event: LobbyHookEvent;
  /** /^[A-Za-z0-9-]{1,64}$/ */
  sessionId: string;
  /** Nur innerhalb eines Subagenten; /^[A-Za-z0-9_-]{1,64}$/ */
  agentId?: string;
  /** Agentenname, z. B. "backend" oder "plugin:name"; /^[A-Za-z0-9:_-]{1,64}$/ */
  agentType?: string;
  tool?: LobbyTool;
  /** Nur bei Bash/PowerShell: Ergebnis der festen Testbefehl-Liste; der Befehl wird nie gespeichert */
  commandKind?: LobbyCommandKind;
  /** Nur Notification */
  notification?: LobbyNotification;
  /** Nur StopFailure; unbekannte Werte werden zu 'unknown' */
  error?: LobbyError;
  /** Nur bei event 'Stop' */
  waitingOn?: LobbyWaitingOn;
  /**
   * 'agent-gone' ⇔ event 'SubagentStop' mit agentId. Marker erscheinen nie selbst als Mitglied.
   */
  marker?: LobbyMarker;
}

/** Fragen-Board einer Sitzung (`board-<sessionId>.json`, ADR 0009 Nachtrag, Issue #243). */
export const LOBBY_BOARD_VERSION = 1;
export const LOBBY_BOARD_MAX_ENTRIES = 5;
export const LOBBY_BOARD_MAX_ID_CHARS = 24;
export const LOBBY_BOARD_MAX_TEXT_CHARS = 60;

export interface LobbyBoardEntry {
  /** /^[A-Za-z0-9_-]{1,24}$/ */
  id: string;
  /** Kurztext, 1 bis 60 Zeichen aus Buchstaben, Ziffern, Leerzeichen und einfacher Zeichensetzung */
  text: string;
  /** ISO 8601, Zeit des ersten `add` dieser ID */
  ts: string;
}

/** Offene Fragen des Moderators an Marc; Inhalt genau einer Board-Datei. */
export interface LobbyBoard {
  v: typeof LOBBY_BOARD_VERSION;
  sessionId: string;
  entries: LobbyBoardEntry[];
}

export const LOBBY_SNAPSHOT_VERSION = 1;

export type LobbyState = 'working' | 'thinking' | 'permission' | 'question' | 'paused';

/** Feste Tätigkeitskategorien – das einzige, was die Lobby als Tätigkeit anzeigt. */
export const LOBBY_ACTIVITIES = [
  'needs-you',
  'has-question',
  'error',
  'waiting',
  'waiting-for-agents',
  'waiting-for-checks',
  'analyzing-security',
  'designing',
  'testing',
  'running-command',
  'writing-code',
  'reading',
  'researching',
  'delegating',
  'using-tool',
  'working',
  'thinking',
] as const;
export type LobbyActivity = (typeof LOBBY_ACTIVITIES)[number];

/** Verniedlichte deutsche Anzeigetexte zu den Kategorien. */
export const LOBBY_ACTIVITY_LABELS: Readonly<Record<LobbyActivity, string>> = {
  'needs-you': 'braucht dich',
  'has-question': 'hat eine Frage',
  error: 'hat sich verschluckt',
  waiting: 'wartet auf dich',
  'waiting-for-agents': 'wartet auf Agenten',
  'waiting-for-checks': 'wartet auf GitHub-Prüfungen',
  'analyzing-security': 'analysiert Sicherheit',
  designing: 'entwirft Ideen',
  testing: 'testet',
  'running-command': 'tippt Befehle',
  'writing-code': 'schreibt Code',
  reading: 'liest sich ein',
  researching: 'recherchiert',
  delegating: 'holt Hilfe',
  'using-tool': 'bastelt mit Werkzeug',
  working: 'werkelt',
  thinking: 'denkt nach',
};

export interface LobbyMember {
  /** Stabil: "session:<sessionId>" oder "agent:<agentId>" */
  key: string;
  role: 'moderator' | 'subagent';
  /** Agentenname, für den Moderator "moderator" */
  agentName: string;
  /** 1, 2, … bei mehreren Mitgliedern gleichen Namens */
  instance: number;
  state: LobbyState;
  /** Nur ein Schlüssel aus LOBBY_ACTIVITIES, nie Freitext */
  activity: LobbyActivity;
  /** Nur bei `waiting-for-agents`: Namen der laufenden Unter-Agenten, 1 bis LOBBY_MAX_WAITING_FOR, ohne Duplikate */
  waitingFor?: string[];
  /**
   * true ⇔ das Fragen-Board der Sitzung hat mindestens einen nicht veralteten Eintrag (nur
   * Moderator), sonst weggelassen. Unabhängig von state/activity: steuert „!“, orange Box und
   * Sortierung.
   */
  needsUser?: true;
  /** Genau dann gesetzt, wenn `needsUser`: IDs der offenen Einträge (1 bis 5); neue ID ⇒ Ton. */
  questionIds?: string[];
  /** ISO 8601, Zeit des letzten Ereignisses */
  since: string;
}

export interface LobbyIdleAgent {
  name: string;
  color?: string;
}

export const LOBBY_USAGE_FILE = 'usage-5h.json';
export const LOBBY_USAGE_VERSION = 1;
/** Längstes plausibles Fenster bis zum Reset: 5 h plus 60 s Uhrenabweichung. */
export const LOBBY_USAGE_MAX_AHEAD_MS = 5 * 60 * 60_000 + 60_000;

/** Inhalt von usage-5h.json (vom Statuszeilen-Skript geschrieben). */
export interface LobbyUsageRecord {
  v: typeof LOBBY_USAGE_VERSION;
  /** Ganze Zahl 0–100 */
  fiveHourPercent: number;
  /** Unix-Epoch-Sekunden, ganze Zahl */
  resetsAt: number;
}

/** Im Snapshot, nur solange gültig. */
export interface LobbyUsage {
  fiveHourPercent: number;
  /** ISO 8601 */
  resetsAt: string;
}

export interface LobbySnapshot {
  version: typeof LOBBY_SNAPSHOT_VERSION;
  /** Nicht Teil des ETag */
  generatedAt: string;
  /** Sortiert: permission, question, working, thinking, paused; dann nach since */
  active: LobbyMember[];
  idle: LobbyIdleAgent[];
  errors: SourceError[];
  /** 5-Stunden-Nutzung; fehlt, wenn unbekannt oder abgelaufen (ADR 0010) */
  usage?: LobbyUsage;
}

export const LOBBY_STALE_ACTIVE_MS = 30 * 60_000;
export const LOBBY_STALE_WAITING_MS = 4 * 60 * 60_000;
/** Unter-Agent mit letztem Ereignis StopFailure verschwindet nach so langer Zeit (kein SubagentStop folgt). */
export const LOBBY_STALE_FAILED_AGENT_MS = 2 * 60_000;
export const LOBBY_MAX_RECORD_AGE_MS = 24 * 60 * 60_000;
export const LOBBY_MAX_FUTURE_MS = 60_000;
export const LOBBY_MAX_RECORDS = 50;
/** Höchstens so viele Namen in `waitingFor`. */
export const LOBBY_MAX_WAITING_FOR = 5;
/** Weitere Grenzen: Hook-stdin ≤ 64 KiB, Snapshot-Antwort ≤ 64 KiB. */
export const LOBBY_MAX_RECORD_BYTES = 1024;
/** Nach so langer Zeit räumt der Hook Grabsteine auf (hier nur gespiegelt; die Ableitung nutzt sie nicht). */
export const LOBBY_GONE_MARKER_MS = 10 * 60_000;
