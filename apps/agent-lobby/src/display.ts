import type { LobbyActivity, LobbyMember, LobbyState } from '@cc-setup/shared';
import type { LobbyView } from './validate.js';

// Feste Zuordnungstabellen: Anzeigetexte und CSS-Klassen kommen nie aus der Antwort (T-4).
export const ACTIVITY_TEXT: Readonly<Record<LobbyActivity, string>> = {
  'needs-you': 'braucht dich',
  'has-question': 'hat eine Frage',
  error: 'hat sich verschluckt',
  waiting: 'wartet auf dich',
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

export const STATE_TEXT: Readonly<Record<LobbyState, string>> = {
  working: 'Arbeitet',
  thinking: 'Denkt nach',
  permission: 'Erlaubnis nötig',
  question: 'Rückfrage',
  paused: 'Wartet',
};

export const STATE_CLASS: Readonly<Record<LobbyState, string>> = {
  working: 'dot-working',
  thinking: 'dot-thinking',
  permission: 'dot-permission',
  question: 'dot-question',
  paused: 'dot-paused',
};

const MODERATOR_NAME = 'moderator';

function isModerator(member: LobbyMember): boolean {
  return member.role === 'moderator' && member.agentName === MODERATOR_NAME;
}

/** Namen je Mitglied; nur bei mehreren Mitgliedern gleichen Namens mit Nummer ("n8n 1"). */
export function memberLabels(members: readonly LobbyMember[]): string[] {
  const counts = new Map<string, number>();
  for (const m of members) counts.set(m.agentName, (counts.get(m.agentName) ?? 0) + 1);
  return members.map((m) => {
    if (isModerator(m)) return 'Moderator';
    return (counts.get(m.agentName) ?? 0) > 1
      ? `${m.agentName} ${String(m.instance)}`
      : m.agentName;
  });
}

export function idleLabel(name: string): string {
  return name === MODERATOR_NAME ? 'Moderator' : name;
}

/** Erster Buchstabe als feste "Bild"-Darstellung des Avatars (Stufe 1, keine Icons aus Daten). */
export function avatarLetter(name: string): string {
  return Array.from(name)[0]?.toUpperCase() ?? '?';
}

/** Vergleichsschlüssel: gleiche Anzeige → gleicher Schlüssel (ohne `generatedAt`). */
export function contentKey(view: LobbyView): string {
  return JSON.stringify(view);
}
