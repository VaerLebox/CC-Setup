import { parseLobbyResponse, type LobbyView } from './validate.js';

export type BackendCommand = 'fetch_lobby' | 'play_alert';
export type Invoke = (command: BackendCommand, args?: Record<string, unknown>) => Promise<unknown>;

export type PollResult =
  | { kind: 'unchanged' }
  | { kind: 'changed'; etag: string | null; view: LobbyView }
  | { kind: 'error' };

const ETAG = /^(?:W\/)?"[A-Za-z0-9_-]{1,64}"$/;

function isFields(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Fragt über den Rust-Befehl `fetch_lobby` ab (If-None-Match/304 laufen im Rust-Client, die
 * Webview setzt keine Header und löst keinen CORS-Preflight aus). Bei 304 wird nichts geparst.
 */
export async function pollLobby(invoke: Invoke, etag: string | null): Promise<PollResult> {
  let answer: unknown;
  try {
    answer = await invoke('fetch_lobby', { etag });
  } catch {
    // Dienst nicht erreichbar oder Antwort unbrauchbar: gleiche Anzeige, kein Detail (I-3).
    return { kind: 'error' };
  }
  if (!isFields(answer)) return { kind: 'error' };
  if (answer['status'] === 'notModified') return { kind: 'unchanged' };
  if (answer['status'] !== 'modified' || typeof answer['body'] !== 'string')
    return { kind: 'error' };
  const view = parseLobbyResponse(answer['body']);
  if (view === null) return { kind: 'error' };
  const rawEtag = answer['etag'];
  return {
    kind: 'changed',
    etag: typeof rawEtag === 'string' && ETAG.test(rawEtag) ? rawEtag : null,
    view,
  };
}
