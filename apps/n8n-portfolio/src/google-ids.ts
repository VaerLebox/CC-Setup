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
  'sheetId',
  'presentationId',
  'documentURL',
  'parents',
]);
/** Vom Resource Locator zwischengespeicherte Titel und URLs der Ressource. */
const CACHED_KEYS = ['cachedResultName', 'cachedResultUrl'] as const;
/** Absichtlich Alternation in einer Gruppe: URL-Schema nur am Anfang, Google-Domains überall (blockt im Zweifel). */
const GOOGLE_URL = /(?:^\s*https?:\/\/)|(?:docs\.google\.com)|(?:drive\.google\.com)/i;
/** Ein ID-förmiges Literal; so lang ist keine normale Variable oder Methode in einem Ausdruck. */
const ID_LITERAL = /[A-Za-z0-9_-]{15,}/;
/** Dynamische Verweise in Ausdrücken: `$json.x`, `$('Node').item.json.y`, `$node["A"].json`. */
const DYNAMIC_REFERENCE =
  /\$(?:[A-Za-z_]\w*)?(?:\((?:[^()]|\([^()]*\))*\))?(?:\.[A-Za-z_$][\w$]*|\[[^\]]*\])*/g;
/** Zeichenketten-Literale in Ausdrücken (linear: die Alternativen schließen sich aus). */
const QUOTED_LITERAL = /(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g;
const SAFE_PATH_KEY = /^[A-Za-z0-9_-]{1,64}$/;

export function isGoogleNode(type: string): boolean {
  return GOOGLE_NODE_TYPE.test(type);
}

/** Enthält der Wert eine Google-URL (ein führendes `=` eines Ausdrucks zählt nicht)? */
function hasGoogleUrl(value: string): boolean {
  return GOOGLE_URL.test(value.replace(/^=\s*/, ''));
}

/** Enthält ein Ausdruck irgendwo ein Zeichenketten-Literal mit ID-Form oder Google-URL? */
function hasCriticalLiteral(expression: string): boolean {
  return [...expression.matchAll(QUOTED_LITERAL)].some(
    (match) => ID_LITERAL.test(match[2] ?? '') || hasGoogleUrl(match[2] ?? ''),
  );
}

/**
 * Platzhalter und leere Werte sind unkritisch. Ein Ausdruck (`=...`) nur, wenn er kein ID-förmiges
 * oder URL-artiges Literal enthält (auch nicht als Argument oder Index eines `$`-Verweises) und nach
 * Entfernen der dynamischen Verweise kein ID-förmiger Text übrig bleibt.
 */
function isHarmless(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  if (value === '' || value === SHEET_ID_PLACEHOLDER || value === FILE_ID_PLACEHOLDER) {
    return true;
  }
  return (
    value.startsWith('=') &&
    !hasGoogleUrl(value) &&
    !hasCriticalLiteral(value) &&
    !ID_LITERAL.test(value.replace(DYNAMIC_REFERENCE, ''))
  );
}

function placeholderFor(nodeType: string, key: string): string {
  return nodeType === 'n8n-nodes-base.googleSheets' &&
    (key === 'documentId' || key === 'sheetName' || key === 'sheetId')
    ? SHEET_ID_PLACEHOLDER
    : FILE_ID_PLACEHOLDER;
}

/** Resource Locator (`__rl`), auch mit `"true"` als Marker oder ohne Marker (`value` + `mode`). */
function isLocator(object: JsonObject): boolean {
  return (
    object.__rl === true ||
    object.__rl === 'true' ||
    (Object.hasOwn(object, 'value') && Object.hasOwn(object, 'mode'))
  );
}

/** Entfernt zwischengespeicherte Titel/URLs; gibt zurück, ob etwas entfernt wurde. */
function dropCache(locator: JsonObject): boolean {
  let removed = false;
  for (const cached of CACHED_KEYS) {
    if (Object.hasOwn(locator, cached)) {
      Reflect.deleteProperty(locator, cached);
      removed = true;
    }
  }
  return removed;
}

/** Ersetzt den Wert eines Resource Locators; gibt zurück, ob etwas geändert wurde. */
function scrubLocatorValue(locator: JsonObject, key: string, nodeType: string): boolean {
  const value = locator.value;
  // Ein Tabellenblatt-Name ist unkritisch, außer er enthält eine Dokument-URL.
  const critical = key === 'sheetName' ? typeof value === 'string' && hasGoogleUrl(value) : true;
  if (critical && value !== undefined && !isHarmless(value)) {
    locator.value = placeholderFor(nodeType, key);
    locator.mode = 'id';
    return true;
  }
  return false;
}

/** Ersetzt rohe ID-Felder (String oder String-Liste); gibt zurück, ob etwas geändert wurde. */
function scrubPlainId(owner: JsonObject, key: string, nodeType: string): boolean {
  const current = owner[key];
  if (typeof current === 'string' && !isHarmless(current)) {
    owner[key] = placeholderFor(nodeType, key);
    return true;
  }
  if (!Array.isArray(current)) {
    return false;
  }
  let changed = false;
  (current as unknown[]).forEach((item, index) => {
    if (typeof item === 'string' && !isHarmless(item)) {
      current[index] = placeholderFor(nodeType, key);
      changed = true;
    }
  });
  return changed;
}

/**
 * Ersetzt in den Parametern eines Google-Nodes echte Ressourcen-IDs (Resource Locators und rohe
 * ID-Felder, nur bei Google-Nodes) durch Platzhalter und entfernt bei jedem Node zwischengespeicherte
 * Titel/URLs aus Resource Locators. Verändert `value`
 * direkt und liefert die Pfade der geänderten Stellen (nie die Werte).
 */
export function scrubGoogleIds(value: unknown, path: string, nodeType: string): string[] {
  const changedPaths: string[] = [];
  const google = isGoogleNode(nodeType);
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
    // Die Auswahl eines Unter-Workflows behält `cachedResultName` (ADR 0006); `scrubWorkflowReference`
    // und `checkWorkflowReferences` prüfen sie, ihre URL fällt dort weg.
    if (isLocator(current) && !(key === 'workflowId' && !google)) {
      const dropped = dropCache(current);
      const replaced = google && scrubLocatorValue(current, key, nodeType);
      if (dropped || replaced) {
        changedPaths.push(currentPath);
      }
    }
    for (const [index, [childKey, child]] of Object.entries(current).entries()) {
      if (isForbiddenKey(childKey)) {
        continue;
      }
      const safeKey = SAFE_PATH_KEY.test(childKey) ? childKey : `[key#${String(index)}]`;
      const childPath = currentPath === '' ? safeKey : `${currentPath}.${safeKey}`;
      const isRaw = typeof child === 'string' || (Array.isArray(child) && child.length > 0);
      if (
        google &&
        PLAIN_ID_KEYS.has(childKey) &&
        isRaw &&
        scrubPlainId(current, childKey, nodeType)
      ) {
        changedPaths.push(childPath);
      } else {
        visit(child, childPath, childKey);
      }
    }
  };
  visit(value, path, '');
  return changedPaths;
}
