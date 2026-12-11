import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DASHBOARD_SNAPSHOT_VERSION, type DashboardSnapshot } from '@cc-setup/shared';
import { parsePort } from './config.js';
import { startDashboard, type RunningDashboard } from './server.js';

// Oberflächen-Build (#11) liegt fest im Paket, nicht in einer Umgebungsvariable.
export const STATIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../ui/dist',
);

// Platzhalter, bis die echte Datenquelle (#16) angebunden ist.
export function placeholderSnapshot(): Promise<DashboardSnapshot> {
  return Promise.resolve({
    version: DASHBOARD_SNAPSHOT_VERSION,
    generatedAt: new Date().toISOString(),
    repo: 'unknown/unknown',
    agents: [],
    unassigned: [],
    errors: [{ source: 'agents', message: 'Data source not connected yet' }],
  });
}

/** Startet den Dienst aus der Umgebung; bei Fehlern Exit-Code 1 und keine Details. */
export async function launch(
  env: Record<string, string | undefined>,
  log: (message: string) => void,
  error: (message: string) => void,
  staticDir: string = STATIC_DIR,
): Promise<{ exitCode: 0 | 1; dashboard?: RunningDashboard }> {
  try {
    const dashboard = await startDashboard({
      getSnapshot: placeholderSnapshot,
      staticDir,
      port: parsePort(env['DASHBOARD_PORT']),
      log,
    });
    return { exitCode: 0, dashboard };
  } catch (failure) {
    error(failure instanceof Error ? failure.message : 'Dashboard could not start');
    return { exitCode: 1 };
  }
}

type Signals = Pick<NodeJS.Process, 'once' | 'exit'>;

/** Beendet den Dienst sauber bei SIGINT/SIGTERM. */
export function stopOnSignals(dashboard: Pick<RunningDashboard, 'close'>, proc: Signals): void {
  const stop = () => void dashboard.close().then(() => proc.exit(0));
  proc.once('SIGINT', stop);
  proc.once('SIGTERM', stop);
}
