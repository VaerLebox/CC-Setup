import type { AgentInfo } from './dashboard-types.js';
import { sanitizeDisplayText } from './github.js';

/** Maximale Größe einer Agentendatei, die wir überhaupt betrachten (Zeichen). */
export const MAX_FRONTMATTER_INPUT_LENGTH = 64 * 1024;
export const MAX_DESCRIPTION_LENGTH = 500;

export const AGENT_COLORS = [
  'red',
  'blue',
  'green',
  'yellow',
  'purple',
  'orange',
  'pink',
  'cyan',
] as const;

const AGENT_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const MODEL = /^[a-z0-9.-]{1,40}$/;
// Nur Schlüssel ganz links (keine Einrückung) gehören zur obersten Ebene.
// YAML-Blockskalare (`>`, `|` mit Modifikatoren) werden nicht unterstützt; die Datei gilt dann als ungültig.
const BLOCK_SCALAR = /^[>|][+-]?[0-9]*$/;
const TOP_LEVEL_KEY = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/;
// Schreibweisen, die ein YAML-Parser als bekannten Schlüssel läse (`name : x`, `"name": x`).
const ODD_LINE_BREAK = /[\r\u0085\u2028\u2029]/;
const LOOSE_KNOWN_KEY = /^(["']?)(?:name|description|model|color)\1[ \t]*:/;

function unquote(raw: string): string {
  const value = raw.trim();
  const first = value.charAt(0);
  if (value.length >= 2 && (first === '"' || first === "'") && value.endsWith(first)) {
    return value.slice(1, -1);
  }
  return value;
}

/** Liest die Felder der obersten Ebene; verschachtelte Blöcke (z. B. `hooks`) werden übersprungen. */
function readTopLevelFields(markdown: string): Map<string, string> | null {
  const lines = markdown.split(/\r?\n/, 200);
  if (lines[0] !== '---') {
    return null;
  }
  // Übrig gebliebene Zeilenumbrüche (einzelnes CR, NEL, LS, PS) werden von YAML-Parsern anders gelesen.
  if (lines.some((line) => ODD_LINE_BREAK.test(line))) {
    return null;
  }
  const fields = new Map<string, string>();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line === '---') {
      return fields;
    }
    // Maskierte/gequotete Schlüssel (`"n\x61me"`) und explizite Schlüssel (`? name`) sind nicht prüfbar.
    if (/^["'?]/.test(line)) {
      return null;
    }
    const match = TOP_LEVEL_KEY.exec(line);
    if (match?.[1] === undefined) {
      if (LOOSE_KNOWN_KEY.test(line)) {
        return null;
      }
      continue;
    }
    const raw = (match[2] ?? '').trim();
    // Doppelte Schlüssel sind mehrdeutig (YAML: letzter gewinnt) und werden abgelehnt.
    if (fields.has(match[1]) || BLOCK_SCALAR.test(raw)) {
      return null;
    }
    fields.set(match[1], unquote(raw));
  }
  return null; // Frontmatter nicht geschlossen
}

/**
 * Liest `name`, `description`, `model` und `color` aus dem Frontmatter einer Agentendatei.
 * Gibt `null` zurück, wenn das Frontmatter fehlt oder `name`/`description` ungültig sind.
 */
export function parseAgentFrontmatter(markdown: string): AgentInfo | null {
  if (typeof markdown !== 'string' || markdown.length > MAX_FRONTMATTER_INPUT_LENGTH) {
    return null;
  }
  const fields = readTopLevelFields(markdown);
  if (fields === null) {
    return null;
  }
  const name = fields.get('name') ?? '';
  if (!AGENT_NAME.test(name)) {
    return null;
  }
  const description = sanitizeDisplayText(fields.get('description') ?? '', MAX_DESCRIPTION_LENGTH);
  if (description === '') {
    return null;
  }
  const agent: AgentInfo = { name, description };
  const model = fields.get('model');
  if (model !== undefined && MODEL.test(model)) {
    agent.model = model;
  }
  const color = fields.get('color');
  if (color !== undefined && (AGENT_COLORS as readonly string[]).includes(color)) {
    agent.color = color;
  }
  return agent;
}
