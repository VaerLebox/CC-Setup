import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DashboardSnapshot, LobbySnapshot } from '@cc-setup/shared';
import { parsePort } from './config.js';
import { createLobbySource } from './lobby-source.js';
import { createSnapshotSource } from './snapshot-source.js';
import { startDashboard, type RunningDashboard } from './server.js';

// Oberflächen-Build (#11) liegt fest im Paket, nicht in einer Umgebungsvariable.
export const STATIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../ui/dist',
);

/** Startet den Dienst aus der Umgebung; bei Fehlern Exit-Code 1 und keine Details. */
export async function launch(
  env: Record<string, string | undefined>,
  log: (message: string) => void,
  error: (message: string) => void,
  staticDir: string = STATIC_DIR,
  getSnapshot: () => Promise<DashboardSnapshot> = createSnapshotSource({ log: error }),
  getLobby: () => Promise<LobbySnapshot> = createLobbySource({ log: error }),
): Promise<{ exitCode: 0 | 1; dashboard?: RunningDashboard }> {
  try {
    const dashboard = await startDashboard({
      getSnapshot,
      getLobby,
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
