// Vorbedingungen für den Stop-Hook: unterscheidet "pnpm fehlt" von "node_modules fehlt".
// Reine Funktion ohne Seiteneffekte, damit sie testbar ist. Jeder Fehlerfall blockiert (fail-closed).

export const PNPM_MISSING_REASON =
  'pnpm wurde nicht gefunden (nicht im PATH). Führe `corepack enable pnpm` aus (siehe docs/einrichtung.md) und danach `pnpm verify`.';
export const DEPS_MISSING_REASON =
  'Abhängigkeiten fehlen (node_modules nicht vorhanden). Führe `pnpm install --frozen-lockfile` aus und danach `pnpm verify`.';

export const PNPM_TIMEOUT_REASON =
  '`pnpm --version` antwortet nicht (Zeitüberschreitung). Prüfe, ob pnpm/corepack hängt (z. B. wartet corepack auf einen Download), und starte danach `pnpm verify`.';
export const UNEXPECTED_ERROR_REASON =
  'Der Stop-Hook ist unerwartet fehlgeschlagen. Führe `pnpm verify` manuell aus und melde den Fehler.';

// Zeitbudget: Hook-Timeout in den Agent-Definitionen (timeout: 600). Läuft der Hook länger,
// wird er abgebrochen und der Stopp erlaubt (fail-open). Daher bleibt die Summe deutlich darunter.
export const HOOK_TIMEOUT_MS = 600 * 1000;
export const PNPM_VERSION_TIMEOUT_MS = 15 * 1000;
export const VERIFY_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * @param {{ pnpmAvailable: boolean, pnpmTimedOut?: boolean, nodeModulesExists: boolean }} state
 * @returns {string | null} Blockgrund oder null, wenn alles vorhanden ist
 */
export function checkPrerequisites({ pnpmAvailable, pnpmTimedOut = false, nodeModulesExists }) {
  if (pnpmTimedOut) return PNPM_TIMEOUT_REASON;
  if (!pnpmAvailable) return PNPM_MISSING_REASON;
  if (!nodeModulesExists) return DEPS_MISSING_REASON;
  return null;
}
