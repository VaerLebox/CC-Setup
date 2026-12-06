/**
 * Maximale Länge eines Dateinamens in Zeichen (gängiges Dateisystem-Limit: 255 Bytes).
 */
export const MAX_FILE_NAME_LENGTH = 200;

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
// Steuerzeichen und Zeichen, die unter Windows in Dateinamen verboten sind.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;

function trimTrailingDotsAndSpaces(value: string): string {
  let end = value.length;
  while (end > 0 && (value[end - 1] === '.' || value[end - 1] === ' ')) {
    end--;
  }
  return value.slice(0, end);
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

  let name = baseName.normalize('NFC').replace(FORBIDDEN_CHARS, '_').trim();

  // Führende Punkte entfernen (versteckte Dateien, "." und "..").
  name = name.replace(/^\.+/, '');
  // Abschließende Punkte und Leerzeichen sind unter Windows ungültig.
  // Bewusst ohne Regex (/[. ]+$/ wäre bei langen Eingaben quadratisch langsam).
  name = trimTrailingDotsAndSpaces(name);

  if (name.length === 0) {
    return 'datei';
  }

  const dotIndex = name.lastIndexOf('.');
  const stem = dotIndex > 0 ? name.slice(0, dotIndex) : name;
  const extension = dotIndex > 0 ? name.slice(dotIndex) : '';

  const safeStem = WINDOWS_RESERVED.test(stem) ? `_${stem}` : stem;
  const result = safeStem + extension;

  if (result.length <= MAX_FILE_NAME_LENGTH) {
    return result;
  }

  const keptExtension = extension.length < 20 ? extension : '';
  return safeStem.slice(0, MAX_FILE_NAME_LENGTH - keptExtension.length) + keptExtension;
}
