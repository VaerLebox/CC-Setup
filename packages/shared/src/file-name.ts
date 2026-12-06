/**
 * Maximale Länge eines Dateinamens in Zeichen (gängiges Dateisystem-Limit: 255 Bytes).
 */
export const MAX_FILE_NAME_LENGTH = 200;

// Windows-Gerätenamen (auch mit hochgestellten Ziffern und CONIN$/CONOUT$).
const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
// Steuerzeichen und Zeichen, die unter Windows in Dateinamen verboten sind.
// eslint-disable-next-line no-control-regex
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

/**
 * Setzt Stamm und Endung zusammen und kürzt auf die Maximallänge. Danach wird der Stamm erneut
 * von Punkten und Leerraum befreit, da das Kürzen sie wieder an das Ende bringen kann.
 */
function joinWithinLimit(stem: string, extension: string): string {
  if (stem.length + extension.length <= MAX_FILE_NAME_LENGTH) {
    return stem + extension;
  }
  const keptExtension = extension.length < 20 ? extension : '';
  const cutStem = stem.slice(0, MAX_FILE_NAME_LENGTH - keptExtension.length);
  return trimTrailingDotsAndWhitespace(cutStem) + keptExtension;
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

  const cleaned = baseName.normalize('NFC').replace(FORBIDDEN_CHARS, '_');

  // Führende Punkte und Leerraum entfernen (versteckte Dateien, "." und "..").
  // Abschließende Punkte und Leerraum sind unter Windows ungültig.
  const name = trimTrailingDotsAndWhitespace(trimLeadingDotsAndWhitespace(cleaned));

  if (name.length === 0) {
    return 'datei';
  }

  const dotIndex = name.lastIndexOf('.');
  const hasExtension = dotIndex > 0;
  // Punkte und Leerraum direkt vor der Endung ("bericht . .pdf") entfernen.
  const stem = trimTrailingDotsAndWhitespace(hasExtension ? name.slice(0, dotIndex) : name);
  const extension = hasExtension ? name.slice(dotIndex) : '';

  const result = joinWithinLimit(stem, extension);
  // Erst nach dem Kürzen prüfen: Das Kürzen kann einen Gerätenamen erzeugen ("con" + Leerzeichen).
  if (isReservedDeviceName(result)) {
    return joinWithinLimit(`_${stem}`, extension);
  }
  return result;
}
