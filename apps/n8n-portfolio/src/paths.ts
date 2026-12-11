import path from 'node:path';
import { sanitizeFileName } from '@cc-setup/shared';
import { fail } from './guards.js';
import { isValidSlug, isValidSubName } from './parse.js';

/**
 * Berechnet den Zielpfad einer Datei unterhalb von `<packageRoot>/workflows/<slug>/`.
 *
 * Der Slug muss dem Slug-Format entsprechen und unverändert durch `sanitizeFileName` gehen;
 * der Dateiname wird mit `sanitizeFileName` bereinigt. Schreibt nichts, gibt nur den Pfad zurück.
 */
export function workflowFilePath(packageRoot: string, slug: string, fileName: string): string {
  if (!isValidSlug(slug) || sanitizeFileName(slug) !== slug) {
    return fail('Invalid workflow slug.');
  }
  const workflowsDir = path.resolve(packageRoot, 'workflows');
  const target = path.join(workflowsDir, slug, sanitizeFileName(fileName));
  // Letzte Absicherung: das Ergebnis liegt garantiert unterhalb von workflows/.
  if (!target.startsWith(workflowsDir + path.sep)) {
    return fail('Target path is outside the workflows folder.');
  }
  return target;
}

/** Dateinamen eines Unter-Workflows im Slug-Ordner; der Name muss vorher geprüft sein. */
export function subWorkflowFiles(name: string): { workflow: string; screenshot: string } {
  if (!isValidSubName(name)) {
    return fail('Invalid sub-workflow name.');
  }
  return { workflow: `sub-${name}.json`, screenshot: `screenshot-sub-${name}.png` };
}
