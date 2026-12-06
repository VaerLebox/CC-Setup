/**
 * Maximale Länge eines Dateinamens in Zeichen (gängiges Dateisystem-Limit: 255 Bytes).
 */
export const MAX_FILE_NAME_LENGTH = 200;

// Windows-Gerätenamen (auch mit hochgestellten Ziffern und CONIN$/CONOUT$).
const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
// Steuerzeichen und Zeichen, die unter Windows in Dateinamen verboten sind.
// eslint-disable-next-line no-control-regex -- Steuerzeichen sollen gerade erkannt und ersetzt werden.
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;

function isDotOrWhitespace(char: string): boolean {
  return char === '.' || char.trim() === '';
}

// Bewusst ohne Regex (/[.\s]+$/ wäre bei langen Eingaben quadratisch langsam).
function trimTrailingDotsAndWhitespace(value: string): string {
  let end = value.length;
  while (end > 0 && isDotOrWhitespace(value.charAt(end - 1))) {
    end--;
  }
  return value.slice(0, end);
}

function trimLeadingDotsAndWhitespace(value: string): string {
  let start = 0;
  while (start < value.length && isDotOrWhitespace(value.charAt(start))) {
    start++;
  }
  return value.slice(start);
}

/**
 * Windows behandelt auch "CON .txt" oder "nul.tar.gz" als Gerät: Es zählt der Teil vor dem
 * ersten Punkt, ohne abschließende Leerzeichen.
 */
function isReservedDeviceName(name: string): boolean {
  const firstDot = name.indexOf('.');
  const head = firstDot === -1 ? name : name.slice(0, firstDot);
  return WINDOWS_RESERVED.test(head.trimEnd());
}

// Einzelne (ungepaarte) UTF-16-Surrogate; ersetzt durch U+FFFD. Ersatz für String#toWellFormed,
// das in der Ziel-Bibliothek (ES2023) noch nicht typisiert ist.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

function isHighSurrogate(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 0xd800 && code <= 0xdbff;
}

/** Schneidet auf `length` Zeichen und lässt kein halbes Surrogatpaar am Ende zurück. */
function safeSlice(value: string, length: number): string {
  const cut = value.slice(0, length);
  return cut.length > 0 && isHighSurrogate(cut.charAt(cut.length - 1)) ? cut.slice(0, -1) : cut;
}

/**
 * Trennt Stamm und Endung (letzter Punkt) und entfernt Punkte und Leerraum am Ende des Namens
 * und direkt vor der Endung ("bericht . .pdf"). Idempotent.
 */
function normalizeParts(name: string): { stem: string; extension: string } {
  const trimmed = trimTrailingDotsAndWhitespace(name);
  const dotIndex = trimmed.lastIndexOf('.');
  if (dotIndex <= 0) {
    return { stem: trimmed, extension: '' };
  }
  return {
    stem: trimTrailingDotsAndWhitespace(trimmed.slice(0, dotIndex)),
    extension: trimmed.slice(dotIndex),
  };
}

/**
 * Bringt den Namen in Normalform und kürzt ihn auf die Maximallänge. Fällt beim Kürzen eine lange
 * Endung weg, wird der Rest erneut aufgeteilt und bereinigt (der letzte Punkt davor ist dann die
 * neue Endung).
 */
function normalizeAndShorten(name: string): string {
  const { stem, extension } = normalizeParts(name);
  if (stem.length + extension.length <= MAX_FILE_NAME_LENGTH) {
    return stem + extension;
  }
  const keptExtension = extension.length < 20 ? extension : '';
  const cutStem = safeSlice(stem, MAX_FILE_NAME_LENGTH - keptExtension.length);
  const shortened = normalizeParts(cutStem + keptExtension);
  return shortened.stem + shortened.extension;
}

/**
 * Macht einen von außen gelieferten Dateinamen sicher für das Speichern im Zielordner.
 *
 * - entfernt Pfadanteile (kein `../`, keine absoluten Pfade)
 * - ersetzt verbotene Zeichen durch `_`
 * - verhindert reservierte Windows-Namen und versteckte Dateien
 * - begrenzt die Länge und behält dabei die Dateiendung
 *
 * Gibt nie einen leeren String zurück.
 */
export function sanitizeFileName(input: string): string {
  // Nur den letzten Pfadbestandteil behalten (Trenner von Windows und Unix).
  const baseName = input.split(/[\\/]/).pop() ?? '';

  const cleaned = baseName
    .normalize('NFC')
    .replace(LONE_SURROGATE, '\ufffd')
    .replace(FORBIDDEN_CHARS, '_');

  // Führende Punkte und Leerraum entfernen (versteckte Dateien, "." und "..").
  const name = trimLeadingDotsAndWhitespace(cleaned);

  if (trimTrailingDotsAndWhitespace(name).length === 0) {
    return 'datei';
  }

  const result = normalizeAndShorten(name);
  // Erst nach dem Kürzen prüfen: Das Kürzen kann einen Gerätenamen erzeugen ("con" + Leerzeichen).
  return isReservedDeviceName(result) ? normalizeAndShorten(`_${name}`) : result;
}
