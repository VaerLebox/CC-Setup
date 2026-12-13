import type { LobbyView } from './validate.js';

/** Höchstens ein Ton je 30 s (ADR 0007, Abschnitt 3). */
export const ALERT_GAP_MS = 30_000;

const ATTENTION_STATES = new Set(['permission', 'question']);

/**
 * Ton nur, wenn ein Mitglied neu in `permission`/`question` wechselt oder eine neue Frage-ID auf dem
 * Board erscheint (ADR 0009 Nachtrag; Wechsel des Tätigkeitstexts bei bleibendem Board bleibt
 * still). `prev === null` heißt
 * erstes Laden (App-Start, Neuverbindung): kein Ton für bestehende Zustände. Den Zeitstempel
 * `lastAlertAt` setzt der Aufrufer nur bei einem Ton; eine Neuverbindung ändert ihn nicht.
 */
export function needsAttention(
  prev: LobbyView | null,
  next: LobbyView,
  lastAlertAt: number | null,
  now: number,
): boolean {
  if (prev === null) return false;
  if (lastAlertAt !== null && now - lastAlertAt < ALERT_GAP_MS) return false;
  const before = new Map(prev.active.map((m) => [m.key, m]));
  return next.active.some((m) => {
    const old = before.get(m.key);
    const stateChanged = ATTENTION_STATES.has(m.state) && old?.state !== m.state;
    const known = new Set(old?.questionIds ?? []);
    const newQuestion = (m.questionIds ?? []).some((id) => !known.has(id));
    return stateChanged || newQuestion;
  });
}
