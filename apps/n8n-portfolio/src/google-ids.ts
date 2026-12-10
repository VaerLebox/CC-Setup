import { isForbiddenKey, isPlainObject, type JsonObject } from './guards.js';

export const SHEET_ID_PLACEHOLDER = 'YOUR_SHEET_ID';
export const FILE_ID_PLACEHOLDER = 'YOUR_FILE_ID';

const GOOGLE_NODE_TYPE = /^n8n-nodes-base\.google/;
/** Felder, die in älteren Node-Versionen eine rohe Google-ID statt eines Resource Locators halten. */
const PLAIN_ID_KEYS: ReadonlySet<string> = new Set([
  'documentId',
  'fileId',
  'folderId',
  'driveId',
  'spreadsheetId',
]);
/** Vom Resource Locator zwischengespeicherte Titel und URLs der Ressource. */
const CACHED_KEYS = ['cachedResultName', 'cachedResultUrl'] as const;
/** Absichtlich Alternation in einer Gruppe: URL-Schema nur am Anfang, Google-Domains überall (blockt im Zweifel). */
const GOOGLE_URL = /(?:^\s*https?:\/\/)|(?:docs\.google\.com)|(?:drive\.google\.com)/i;
const SAFE_PATH_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export function isGoogleNode(type: string): boolean {
  return GOOGLE_NODE_TYPE.test(type);
}

/** Platzhalter, Ausdrücke (`=...`) und leere Werte sind unkritisch. */
function isHarmless(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (value === '' ||
      value.startsWith('=') ||
      value === SHEET_ID_PLACEHOLDER ||
      value === FILE_ID_PLACEHOLDER)
  );
}

function placeholderFor(nodeType: string, key: string): string {
  return nodeType === 'n8n-nodes-base.googleSheets' && (key === 'documentId' || key === 'sheetName')
    ? SHEET_ID_PLACEHOLDER
    : FILE_ID_PLACEHOLDER;
}

/** Ersetzt den Wert eines Resource Locators; gibt zurück, ob etwas geändert wurde. */
function scrubLocator(locator: JsonObject, key: string, nodeType: string): boolean {
  let changed = false;
  for (const cached of CACHED_KEYS) {
    if (Object.hasOwn(locator, cached)) {
      Reflect.deleteProperty(locator, cached);
      changed = true;
    }
  }
  const value = locator.value;
  // Ein Tabellenblatt-Name ist unkritisch, außer er enthält eine Dokument-URL.
  const critical = key === 'sheetName' ? typeof value === 'string' && GOOGLE_URL.test(value) : true;
  if (critical && value !== undefined && !isHarmless(value)) {
    locator.value = placeholderFor(nodeType, key);
    locator.mode = 'id';
    changed = true;
  }
  return changed;
}

/**
 * Ersetzt in den Parametern eines Google-Nodes echte Ressourcen-IDs (Resource Locators und rohe
 * ID-Felder) durch Platzhalter und entfernt zwischengespeicherte Titel/URLs. Verändert `value`
 * direkt und liefert die Pfade der geänderten Stellen (nie die Werte).
 */
export function scrubGoogleIds(value: unknown, path: string, nodeType: string): string[] {
  const changedPaths: string[] = [];
  const visit = (current: unknown, currentPath: string, key: string): void => {
    if (Array.isArray(current)) {
      (current as unknown[]).forEach((item, index) => {
        visit(item, `${currentPath}[${String(index)}]`, key);
      });
      return;
    }
    if (!isPlainObject(current)) {
      return;
    }
    if (current.__rl === true && scrubLocator(current, key, nodeType)) {
      changedPaths.push(currentPath);
    }
    for (const [index, [childKey, child]] of Object.entries(current).entries()) {
      if (isForbiddenKey(childKey)) {
        continue;
      }
      const safeKey = SAFE_PATH_KEY.test(childKey) ? childKey : `[key#${String(index)}]`;
      const childPath = currentPath === '' ? safeKey : `${currentPath}.${safeKey}`;
      if (PLAIN_ID_KEYS.has(childKey) && typeof child === 'string' && !isHarmless(child)) {
        current[childKey] = placeholderFor(nodeType, childKey);
        changedPaths.push(childPath);
      } else {
        visit(child, childPath, childKey);
      }
    }
  };
  visit(value, path, '');
  return changedPaths;
}
