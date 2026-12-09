// Vorbedingungen für den Stop-Hook: unterscheidet "pnpm fehlt" von "node_modules fehlt".
// Reine Funktion ohne Seiteneffekte, damit sie testbar ist. Jeder Fehlerfall blockiert (fail-closed).

export const PNPM_MISSING_REASON =
  'pnpm wurde nicht gefunden (nicht im PATH). Führe `corepack enable pnpm` aus (siehe docs/einrichtung.md) und danach `pnpm verify`.';
export const DEPS_MISSING_REASON =
  'Abhängigkeiten fehlen (node_modules nicht vorhanden). Führe `pnpm install --frozen-lockfile` aus und danach `pnpm verify`.';

/**
 * @param {{ pnpmAvailable: boolean, nodeModulesExists: boolean }} state
 * @returns {string | null} Blockgrund oder null, wenn alles vorhanden ist
 */
export function checkPrerequisites({ pnpmAvailable, nodeModulesExists }) {
  if (!pnpmAvailable) return PNPM_MISSING_REASON;
  if (!nodeModulesExists) return DEPS_MISSING_REASON;
  return null;
}
