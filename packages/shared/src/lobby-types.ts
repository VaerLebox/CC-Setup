import type { SourceError } from './dashboard-types.js';

/** Version des Ereignisformats in der JSONL-Datei; bei inkompatiblen Änderungen erhöhen. */
export const LOBBY_EVENT_VERSION = 1;

export const LOBBY_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'Interrupt',
] as const;
export type LobbyHookEvent = (typeof LOBBY_HOOK_EVENTS)[number];

/** Eine Zeile der Ereignisdatei (vom Hook geschrieben, vom Dienst validiert). */
export interface LobbyEvent {
  v: typeof LOBBY_EVENT_VERSION;
  /** ISO 8601, Zeit des Hooks */
  ts: string;
  event: LobbyHookEvent;
  /** /^[A-Za-z0-9-]{1,64}$/ */
  sessionId: string;
  /** Nur innerhalb eines Subagenten; /^[A-Za-z0-9_-]{1,64}$/ */
  agentId?: string;
  /** Agentenname, z. B. "backend" oder "plugin:name"; /^[A-Za-z0-9:_-]{1,64}$/ */
  agentType?: string;
  /** Nur Werkzeug-Ereignisse und PermissionRequest; /^[A-Za-z0-9_-]{1,96}$/ */
  tool?: string;
  /** Nur Notification; bekannte notification_type-Werte */
  notification?: string;
  /** Nur StopFailure; Enum-Wert von `error` */
  error?: string;
  /** Nur PreToolUse mit tool === "Agent": Auftrag an einen Subagenten */
  task?: {
    agentType: string;
    /** Ohne Steuerzeichen, höchstens 80 Codepoints */
    description: string;
  };
}

export const LOBBY_SNAPSHOT_VERSION = 1;

export type LobbyState = 'working' | 'thinking' | 'permission' | 'question' | 'paused';

export interface LobbyMember {
  /** Stabil: "session:<sessionId>" oder "agent:<agentId>" */
  key: string;
  role: 'moderator' | 'subagent';
  /** Agentenname, für den Moderator "moderator" */
  agentName: string;
  /** 1, 2, … bei mehreren Mitgliedern gleichen Namens */
  instance: number;
  state: LobbyState;
  /** Kurzbeschreibung, höchstens 80 Zeichen, nur als Text rendern */
  activity: string;
  /** ISO 8601, seit wann der Zustand gilt */
  since: string;
}

export interface LobbyIdleAgent {
  name: string;
  color?: string;
}

export interface LobbySnapshot {
  version: typeof LOBBY_SNAPSHOT_VERSION;
  generatedAt: string;
  /** Sortiert: permission, question, working, thinking, paused; dann nach since */
  active: LobbyMember[];
  idle: LobbyIdleAgent[];
  errors: SourceError[];
}

export const LOBBY_STALE_ACTIVE_MS = 30 * 60_000;
export const LOBBY_STALE_WAITING_MS = 4 * 60 * 60_000;
export const LOBBY_MAX_EVENT_AGE_MS = 24 * 60 * 60_000;
export const LOBBY_MAX_FUTURE_MS = 60_000;
export const LOBBY_MAX_LINE_BYTES = 1024;
export const LOBBY_MAX_DESCRIPTION_LENGTH = 80;
export const LOBBY_MAX_MEMBERS = 50;
export const LOBBY_MAX_OPEN_TASKS = 20;
