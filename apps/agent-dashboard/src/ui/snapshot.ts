import { DASHBOARD_SNAPSHOT_VERSION, type DashboardSnapshot } from '@cc-setup/shared';

export const SNAPSHOT_URL = '/api/snapshot';
export const POLL_INTERVAL_MS = 30_000;
export const REQUEST_TIMEOUT_MS = 10_000;

const CHECK_STATES: readonly unknown[] = ['success', 'failure', 'pending', 'none'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWorkItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['kind'] === 'issue' || value['kind'] === 'pr') &&
    typeof value['number'] === 'number' &&
    Number.isInteger(value['number']) &&
    typeof value['title'] === 'string' &&
    typeof value['url'] === 'string' &&
    (value['isDraft'] === undefined || typeof value['isDraft'] === 'boolean') &&
    CHECK_STATES.includes(value['checks'])
  );
}

function isItemList(value: unknown): boolean {
  return Array.isArray(value) && value.every(isWorkItem);
}

function isAgentStatus(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value['agent'])) return false;
  const agent = value['agent'];
  return (
    typeof agent['name'] === 'string' &&
    typeof agent['description'] === 'string' &&
    (agent['color'] === undefined || typeof agent['color'] === 'string') &&
    isItemList(value['issues']) &&
    isItemList(value['pullRequests'])
  );
}

function isSourceError(value: unknown): boolean {
  return isRecord(value) && typeof value['message'] === 'string';
}

/** Prüft Version und Grundstruktur, bevor irgendetwas gerendert wird. */
export function isDashboardSnapshot(value: unknown): value is DashboardSnapshot {
  return (
    isRecord(value) &&
    value['version'] === DASHBOARD_SNAPSHOT_VERSION &&
    typeof value['generatedAt'] === 'string' &&
    !Number.isNaN(Date.parse(value['generatedAt'])) &&
    typeof value['repo'] === 'string' &&
    Array.isArray(value['agents']) &&
    value['agents'].every(isAgentStatus) &&
    isItemList(value['unassigned']) &&
    Array.isArray(value['errors']) &&
    value['errors'].every(isSourceError)
  );
}

export type FetchResult =
  { ok: true; snapshot: DashboardSnapshot } | { ok: false; message: string };

export const MESSAGE_UNREACHABLE =
  'Der Dashboard-Dienst ist nicht erreichbar. Läuft er noch? Es wird weiter versucht.';
export const MESSAGE_INVALID =
  'Die Antwort des Dienstes hat ein unbekanntes Format oder eine andere Version. Dashboard und Dienst sollten gleich aktuell sein.';

/** Nur lesend (GET) und nur relativ zum eigenen Ursprung. */
export async function fetchSnapshot(fetchImpl: typeof fetch = fetch): Promise<FetchResult> {
  let body: unknown;
  try {
    const response = await fetchImpl(SNAPSHOT_URL, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return { ok: false, message: MESSAGE_UNREACHABLE };
    body = await response.json();
  } catch {
    return { ok: false, message: MESSAGE_UNREACHABLE };
  }
  return isDashboardSnapshot(body)
    ? { ok: true, snapshot: body }
    : { ok: false, message: MESSAGE_INVALID };
}

/**
 * Ruft sofort und danach alle `intervalMs` ab; gibt eine Funktion zum Stoppen zurück.
 * Solange eine Anfrage läuft, wird ein Takt übersprungen: So überlappen Anfragen nicht und
 * eine veraltete Antwort kann keine neuere überschreiben.
 */
export function startPolling(
  load: () => Promise<FetchResult>,
  onResult: (result: FetchResult) => void,
  intervalMs: number = POLL_INTERVAL_MS,
): () => void {
  let stopped = false;
  let inFlight = false;
  const tick = (): void => {
    if (inFlight) return;
    inFlight = true;
    load()
      .then((result) => {
        if (!stopped) onResult(result);
      })
      .catch(() => {
        if (!stopped) onResult({ ok: false, message: MESSAGE_UNREACHABLE });
      })
      .finally(() => {
        inFlight = false;
      });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
