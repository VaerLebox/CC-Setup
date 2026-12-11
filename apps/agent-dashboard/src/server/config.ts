/** Standardport des Dashboards (ADR 0002). */
export const DEFAULT_PORT = 4317;
const MIN_PORT = 1024;
const MAX_PORT = 65535;

/** Liest `DASHBOARD_PORT` und prüft ihn (nur Ziffern, 1024-65535). */
export function parsePort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_PORT;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!(port >= MIN_PORT && port <= MAX_PORT)) {
    throw new Error(
      `DASHBOARD_PORT must be an integer between ${String(MIN_PORT)} and ${String(MAX_PORT)}`,
    );
  }
  return port;
}
