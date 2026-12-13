import type { PollResult } from './client.js';
import { needsAttention } from './attention.js';
import { contentKey } from './display.js';
import type { LobbyView } from './validate.js';

export const ACTIVE_INTERVAL_MS = 1000;
/** Minimiert reicht ein seltener Abruf (ADR 0007, Leerlauf). */
export const HIDDEN_INTERVAL_MS = 5000;

export interface ControllerDeps {
  poll: (etag: string | null) => Promise<PollResult>;
  playAlert: () => Promise<void>;
  /** Nur bei geänderter Anzeige (D-4). */
  onView: (view: LobbyView) => void;
  /** Nur bei Wechsel erreichbar/nicht erreichbar. */
  onConnection: (connected: boolean) => void;
  isHidden: () => boolean;
  now: () => number;
}

/** Fragt wiederholt ab, meldet nur Änderungen und löst bei Bedarf den Ton aus. Gibt `stop` zurück. */
export function startLobbyController(deps: ControllerDeps): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let connected: boolean | null = null;
  let etag: string | null = null;
  let prev: LobbyView | null = null;
  let prevKey: string | null = null;
  // Bleibt bei Verbindungsabbruch erhalten: eine Neuverbindung setzt die 30 s nicht zurück (E-3).
  let lastAlertAt: number | null = null;

  function setConnected(value: boolean): void {
    if (connected === value) return;
    connected = value;
    deps.onConnection(value);
  }

  function accept(next: LobbyView): void {
    const key = contentKey(next);
    if (key === prevKey) return;
    const now = deps.now();
    if (needsAttention(prev, next, lastAlertAt, now)) {
      lastAlertAt = now;
      // Ein fehlgeschlagener Ton ist nicht kritisch; der sichtbare Hinweis bleibt.
      deps.playAlert().catch(() => undefined);
    }
    prev = next;
    prevKey = key;
    deps.onView(next);
  }

  async function tick(): Promise<void> {
    const result = await deps.poll(etag);
    if (stopped) return;
    if (result.kind === 'error') {
      setConnected(false);
      etag = null;
      prev = null;
      prevKey = null;
    } else if (result.kind === 'changed') {
      setConnected(true);
      etag = result.etag;
      accept(result.view);
    }
    timer = setTimeout(
      () => void tick(),
      deps.isHidden() ? HIDDEN_INTERVAL_MS : ACTIVE_INTERVAL_MS,
    );
  }

  timer = setTimeout(() => void tick(), 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
