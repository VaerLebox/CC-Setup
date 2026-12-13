import type { LobbyActivity, LobbyMember, LobbyState, LobbyUsage } from '@cc-setup/shared';
import type { LobbyView } from './validate.js';

// Feste Zuordnungstabellen: Anzeigetexte und CSS-Klassen kommen nie aus der Antwort (T-4).
export const ACTIVITY_TEXT: Readonly<Record<LobbyActivity, string>> = {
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

/** Anzeigetext; bei `waiting-for-agents` mit den (bereits validierten) Namen, nur als Text. */
export function activityText(member: Pick<LobbyMember, 'activity' | 'waitingFor'>): string {
  if (member.activity === 'waiting-for-agents' && member.waitingFor !== undefined) {
    return `wartet auf ${member.waitingFor.join(', ')}`;
  }
  return ACTIVITY_TEXT[member.activity];
}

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

export function isModerator(member: Pick<LobbyMember, 'role' | 'agentName'>): boolean {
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

/** Farbe je Agent (feste Tabelle; Namen von außen sind nur Schlüssel, nie selbst eine Farbe, T-4). */
export const AGENT_COLORS: Readonly<Record<string, string>> = {
  moderator: '#d97757',
  architect: '#8e6bd8',
  backend: '#3f8fe0',
  frontend: '#2fb59a',
  mobile: '#e0709f',
  devops: '#8a9a2b',
  n8n: '#e8b923',
  reviewer: '#b0623a',
  security: '#d94b4b',
  'test-engineer': '#4cb050',
  efficiency: '#4fb8d8',
};

export const FALLBACK_COLOR = '#9a9aa6';
export const IDLE_COLOR = '#5a5a62';

export function agentColor(name: string): string {
  return Object.hasOwn(AGENT_COLORS, name)
    ? (AGENT_COLORS[name] ?? FALLBACK_COLOR)
    : FALLBACK_COLOR;
}

const WAITING_STATES: ReadonlySet<LobbyState> = new Set(['permission', 'question']);
const WAITING_ACTIVITIES: ReadonlySet<LobbyActivity> = new Set([
  'needs-you',
  'has-question',
  'waiting',
]);

/**
 * Wartet das Mitglied auf Marc (Fragen-Board `needsUser`, Erlaubnis, Rückfrage oder entsprechende
 * Aktivität)? `waiting-for-agents`/`waiting-for-checks` allein zählen nicht.
 */
export function waitsForUser(
  member: Pick<LobbyMember, 'state' | 'activity'> & { needsUser?: true },
): boolean {
  return (
    member.needsUser === true ||
    WAITING_STATES.has(member.state) ||
    WAITING_ACTIVITIES.has(member.activity)
  );
}

/** Moderator zuerst, dann Wartende, dann der Rest; innerhalb der Gruppen bleibt die Reihenfolge (stabil). */
export function sortByAttention<
  T extends Pick<LobbyMember, 'state' | 'activity' | 'role' | 'agentName' | 'needsUser'>,
>(members: readonly T[]): T[] {
  const rest = members.filter((m) => !isModerator(m));
  return [
    ...members.filter(isModerator),
    ...rest.filter(waitsForUser),
    ...rest.filter((m) => !waitsForUser(m)),
  ];
}

/** Vergleichsschlüssel: gleiche Anzeige → gleicher Schlüssel (ohne `generatedAt`). */
export function contentKey(view: LobbyView): string {
  return JSON.stringify(view);
}

/** Anzeigetext und Beschriftung der 5-Stunden-Nutzung; nur aus geprüften Zahlen gebaut. */
export function usageDisplay(usage: LobbyUsage): { text: string; label: string } {
  const time = new Date(usage.resetsAt).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const percent = String(usage.fiveHourPercent);
  return {
    text: `${percent} %`,
    label: `5-Stunden-Nutzung ${percent} %, zurückgesetzt um ${time}`,
  };
}

/** Dasharray des Nutzungsrings, Wert auf 0-100 begrenzt. */
export function ringFill(percent: number): string {
  return `${String(Math.min(100, Math.max(0, percent)))} 100`;
}
