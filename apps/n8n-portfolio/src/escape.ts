/**
 * Die einzige Escape-Funktion für HTML und SVG/XML (ADR 0004, Abschnitt 8) sowie die
 * Markdown-Variante. Alle Texte aus Workflows und `meta.json` laufen hier durch.
 */

// Steuerzeichen (außer Tab/Zeilenumbruch), C1, Bidi-Steuerzeichen, Zero-Width, BOM, nicht
// zeichenbare Codepunkte. In XML 1.0 sind die meisten davon ohnehin verboten.
// Der Ausdruck steht als String, damit die Zeichen lesbar bleiben.
const UNSAFE_CHARS = new RegExp(
  // eslint-disable-next-line no-control-regex -- Steuerzeichen sollen hier gezielt entfernt werden
  '[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\ufeff\\ufff9-\\ufffe]',
  'g',
);

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Entfernt unsichtbare und steuernde Zeichen. */
export function stripUnsafeChars(text: string): string {
  return text.replace(UNSAFE_CHARS, '');
}

/** Escaped Text für HTML-Inhalt, HTML-Attribute und SVG/XML. */
export function escapeText(text: string): string {
  return stripUnsafeChars(text).replace(/[&<>"']/g, (char) => HTML_ENTITIES[char] ?? char);
}

/** Escaped Text für Markdown: einzeilig, Sonderzeichen mit Backslash entschärft. */
export function escapeMarkdown(text: string): string {
  return stripUnsafeChars(text)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_{}[\]<>()#+\-.!|~&]/g, (char) => `\\${char}`);
}

/** Kürzt auf `max` Zeichen (nach Codepunkten) und hängt "…" an. */
export function truncate(text: string, max: number): string {
  const chars = Array.from(stripUnsafeChars(text));
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}
