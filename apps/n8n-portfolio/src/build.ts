import fs from 'node:fs';
import path from 'node:path';
import { checkPlainText, checkWorkflow } from './check.js';
import { checkPortfolio, formatReport } from './check-files.js';
import { ALLOWED_URLS, renderSite } from './render-site.js';
import type { SiteEntry } from './render-site.js';
import { parsePortfolioManifest, parseWorkflowMeta } from './parse.js';
import type { SanitizedWorkflow } from './types.js';

/** Das Bauen bricht ab; die Meldungen enthalten nur maskierte Auszüge und Pfade. */
export class BuildError extends Error {
  constructor(readonly problems: string[]) {
    super(`build failed (${String(problems.length)} problems)`);
    this.name = 'BuildError';
  }
}

const MARKUP_FILE = /\.(html|svg)$/;
const ABSOLUTE_URL = /https?:\/\/[^\s"'<>)\]]+/gi;
const FORBIDDEN_MARKUP: readonly [RegExp, string][] = [
  [/<script/i, 'script element'],
  [/\son[a-z]+\s*=/i, 'event handler attribute'],
  [/javascript:/i, 'javascript: URL'],
  [/=\s*["']?\s*data:|url\(\s*["']?data:/i, 'data: URL'],
  [/foreignobject/i, 'foreignObject'],
];

const HTML_ENTITY = /&(amp|lt|gt|quot|#39);/g;
const ENTITY_CHARS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

/** Macht das Escaping rückgängig, damit Textprüfungen nicht durch Escapen umgangen werden. */
function unescapeOutput(name: string, content: string): string {
  if (name.endsWith('.md')) {
    return content.replace(/\\([\\`*_{}[\]<>()#+\-.!|~&])/g, '$1');
  }
  if (MARKUP_FILE.test(name)) {
    return content.replace(HTML_ENTITY, (_, entity: string) => ENTITY_CHARS[entity] ?? '');
  }
  return content;
}

/**
 * Prüft die komplette Ausgabe (N-E2, N-I2): verbotene Konstrukte in HTML/SVG, absolute Adressen
 * außerhalb der Allowlist (alle Textdateien) und die Textprüfungen aus `check.ts` auf jeder Datei.
 * `workflow.json` wird zusätzlich mit `checkWorkflow` geprüft. Liefert Probleme ohne Rohwerte.
 */
export function verifyOutput(files: Map<string, string>, entries: SiteEntry[]): string[] {
  const problems: string[] = [];
  const metaBySlug = new Map(entries.map((entry) => [entry.meta.slug, entry.meta]));
  for (const [name, content] of files) {
    if (MARKUP_FILE.test(name)) {
      for (const [pattern, label] of FORBIDDEN_MARKUP) {
        if (pattern.test(content)) {
          problems.push(`${name}: contains ${label}.`);
        }
      }
    }
    if (!name.endsWith('.json')) {
      for (const url of content.match(ABSOLUTE_URL) ?? []) {
        if (!ALLOWED_URLS.includes(url)) {
          problems.push(`${name}: absolute URL is not on the allowlist.`);
        }
      }
    }
    // Roh- und Klartext-Fassung prüfen, damit Escaping (z. B. `corp\.test`) nichts verdeckt.
    const slug = /^workflows\/([^/]+)\/workflow\.json$/.exec(name)?.[1];
    const meta = slug === undefined ? undefined : metaBySlug.get(slug);
    const unescaped = unescapeOutput(name, content);
    const texts = unescaped === content ? [content] : [content, unescaped];
    const seen = new Set<string>();
    for (const text of texts) {
      for (const item of checkPlainText(text)) {
        // JSON-Escapes in Code-Knoten (`\\n`, `\\b`) sehen im Rohtext wie UNC-Pfade aus. Die
        // geparsten Strings dieser Datei prüft `checkWorkflow` unten, auch auf lokale Pfade.
        if (meta !== undefined && item.kind === 'local-path') {
          continue;
        }
        const line = `${name}: ${item.kind} at ${item.path} (${item.excerpt}).`;
        if (!seen.has(line)) {
          seen.add(line);
          problems.push(line);
        }
      }
    }
    if (meta !== undefined) {
      for (const item of checkWorkflow(JSON.parse(content) as unknown, meta)) {
        problems.push(`${name}: ${item.kind} at ${item.path} (${item.excerpt}).`);
      }
    }
  }
  return problems;
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
}

/** Liest und prüft das Portfolio (Check aus #36 zuerst) und erzeugt den Baum im Speicher. */
export function renderPortfolio(root: string): Map<string, string> {
  const report = checkPortfolio(root);
  if (report.errors.length + report.findings.length > 0) {
    throw new BuildError(formatReport(report));
  }
  const manifest = parsePortfolioManifest(readJson(path.join(root, 'portfolio.json')));
  const entries: SiteEntry[] = manifest.workflows.map((slug) => {
    const folder = path.join(root, 'workflows', slug);
    return {
      meta: parseWorkflowMeta(readJson(path.join(folder, 'meta.json')), slug),
      workflow: readJson(path.join(folder, 'workflow.json')) as SanitizedWorkflow,
    };
  });
  const changelogFile = path.join(root, 'CHANGELOG.md');
  const changelog = fs.existsSync(changelogFile)
    ? fs.readFileSync(changelogFile, 'utf8')
    : undefined;
  const files = renderSite(manifest, entries, changelog);
  const problems = verifyOutput(files, entries);
  if (problems.length > 0) {
    throw new BuildError(problems);
  }
  return files;
}

/** Baut den Schaufenster-Baum nach `outDir` (ein vorhandener Ordner wird ersetzt). */
export function buildShowcase(root: string, outDir: string): string[] {
  const files = renderPortfolio(root);
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [name, content] of files) {
    const target = path.join(outDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return [...files.keys()].sort();
}
