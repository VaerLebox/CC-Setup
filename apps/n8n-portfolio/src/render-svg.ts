import { escapeText, truncate } from './escape.js';
import { isPlainObject } from './guards.js';
import type { SanitizedNode, SanitizedWorkflow } from './types.js';

const NODE_WIDTH = 168;
const NODE_HEIGHT = 56;
const PADDING = 32;
const STICKY_TYPE = 'n8n-nodes-base.stickyNote';
const DEFAULT_STICKY = { width: 240, height: 160 };
const MAX_STICKY = 4000;

type Category = 'trigger' | 'ai' | 'http' | 'logic' | 'other';

/** Farben mit ausreichend Kontrast zu weißem Text (mindestens 4,5:1). */
const CATEGORY_COLORS: Record<Category, string> = {
  trigger: '#1b6e3c',
  ai: '#6d3fb3',
  http: '#b04a00',
  logic: '#4a5568',
  other: '#1f5fa8',
};

function categoryOf(type: string): Category {
  const lower = type.toLowerCase();
  if (/trigger|webhook|cron|schedule/.test(lower)) {
    return 'trigger';
  }
  if (lower.includes('langchain')) {
    return 'ai';
  }
  if (lower.includes('httprequest')) {
    return 'http';
  }
  if (/\.(if|switch|merge|set|code|function|filter|splitinbatches|wait|noop)$/.test(lower)) {
    return 'logic';
  }
  return 'other';
}

/** Kurzes Typ-Kürzel: letztes Segment, z. B. "httpRequest". */
function typeLabel(type: string): string {
  return truncate(type.slice(type.lastIndexOf('.') + 1), 24);
}

function clampSize(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, MAX_STICKY)
    : fallback;
}

/** Zielknoten-Namen aller Verbindungen eines Knotens (defensiv gelesen). */
function targetsOf(connection: unknown): string[] {
  if (!isPlainObject(connection)) {
    return [];
  }
  const targets: string[] = [];
  for (const outputs of Object.values(connection)) {
    for (const branch of Array.isArray(outputs) ? (outputs as unknown[]) : []) {
      for (const link of Array.isArray(branch) ? (branch as unknown[]) : []) {
        if (isPlainObject(link) && typeof link.node === 'string') {
          targets.push(link.node);
        }
      }
    }
  }
  return targets;
}

function num(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function renderSticky(node: SanitizedNode): string {
  const [x, y] = node.position;
  const width = clampSize(node.parameters.width, DEFAULT_STICKY.width);
  const height = clampSize(node.parameters.height, DEFAULT_STICKY.height);
  return `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" rx="6" fill="#fff6d6" stroke="#e0c96b"/>`;
}

function renderNode(node: SanitizedNode): string {
  const [x, y] = node.position;
  const color = CATEGORY_COLORS[categoryOf(node.type)];
  const opacity = node.disabled === true ? ' opacity="0.5"' : '';
  return [
    `<g${opacity}>`,
    `<rect x="${num(x)}" y="${num(y)}" width="${String(NODE_WIDTH)}" height="${String(NODE_HEIGHT)}" rx="8" fill="${color}"/>`,
    `<text x="${num(x + 12)}" y="${num(y + 24)}" font-size="14" font-weight="600" fill="#ffffff">${escapeText(truncate(node.name, 20))}</text>`,
    `<text x="${num(x + 12)}" y="${num(y + 43)}" font-size="11" fill="#ffffff" fill-opacity="0.9">${escapeText(typeLabel(node.type))}</text>`,
    '</g>',
  ].join('');
}

function renderEdge(from: SanitizedNode, to: SanitizedNode): string {
  const x1 = from.position[0] + NODE_WIDTH;
  const y1 = from.position[1] + NODE_HEIGHT / 2;
  const x2 = to.position[0];
  const y2 = to.position[1] + NODE_HEIGHT / 2;
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return `<path d="M${num(x1)} ${num(y1)} C${num(x1 + bend)} ${num(y1)} ${num(x2 - bend)} ${num(y2)} ${num(x2)} ${num(y2)}" fill="none" stroke="#6b7280" stroke-width="2" marker-end="url(#arrow)"/>`;
}

function bounds(nodes: SanitizedNode[]): { x: number; y: number; width: number; height: number } {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: NODE_WIDTH, height: NODE_HEIGHT };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const sticky = node.type === STICKY_TYPE;
    const width = sticky ? clampSize(node.parameters.width, DEFAULT_STICKY.width) : NODE_WIDTH;
    const height = sticky ? clampSize(node.parameters.height, DEFAULT_STICKY.height) : NODE_HEIGHT;
    minX = Math.min(minX, node.position[0]);
    minY = Math.min(minY, node.position[1]);
    maxX = Math.max(maxX, node.position[0] + width);
    maxY = Math.max(maxY, node.position[1] + height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Alternativtext für das Bild: Titel und Anzahl der Schritte (ohne Notizen). */
export function describeWorkflow(workflow: SanitizedWorkflow): string {
  const count = workflow.nodes.filter((node) => node.type !== STICKY_TYPE).length;
  return `Diagram of the workflow "${truncate(workflow.name, 80)}" with ${String(count)} steps`;
}

/**
 * Zeichnet einen Workflow als SVG: Knoten an ihrer n8n-Position, Verbindungen als Kurven,
 * Notizen als helle Flächen. Reine Funktion; kein Skript, kein `foreignObject`, keine externen
 * Verweise; alle Texte laufen durch `escapeText`.
 */
export function renderWorkflowSvg(workflow: SanitizedWorkflow): string {
  const box = bounds(workflow.nodes);
  const viewBox = [
    num(box.x - PADDING),
    num(box.y - PADDING),
    num(box.width + 2 * PADDING),
    num(box.height + 2 * PADDING),
  ].join(' ');
  const stickies = workflow.nodes.filter((node) => node.type === STICKY_TYPE);
  const steps = workflow.nodes.filter((node) => node.type !== STICKY_TYPE);
  const byName = new Map<string, SanitizedNode>();
  for (const node of steps) {
    if (!byName.has(node.name)) {
      byName.set(node.name, node);
    }
  }
  const edges: string[] = [];
  for (const [source, connection] of Object.entries(workflow.connections)) {
    const from = byName.get(source);
    for (const target of targetsOf(connection)) {
      const to = byName.get(target);
      if (from !== undefined && to !== undefined) {
        edges.push(renderEdge(from, to));
      }
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-labelledby="t d" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif">`,
    `<title id="t">${escapeText(truncate(workflow.name, 80))}</title>`,
    `<desc id="d">${escapeText(describeWorkflow(workflow))}</desc>`,
    '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#6b7280"/></marker></defs>',
    ...stickies.map(renderSticky),
    ...edges,
    ...steps.map(renderNode),
    '</svg>',
    '',
  ].join('\n');
}
