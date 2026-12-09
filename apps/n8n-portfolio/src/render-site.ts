import { escapeMarkdown, escapeText } from './escape.js';
import { describeWorkflow, renderWorkflowSvg } from './render-svg.js';
import type { PortfolioManifest, SanitizedWorkflow, WorkflowMeta } from './types.js';

export interface SiteEntry {
  meta: WorkflowMeta;
  workflow: SanitizedWorkflow;
}

/** Die einzigen absoluten Adressen, die in HTML, SVG und Markdown vorkommen dürfen. */
export const ALLOWED_URLS: readonly string[] = [
  'http://www.w3.org/2000/svg', // XML-Namensraum im SVG, wird nie geladen
  'https://docs.n8n.io/workflows/export-import/',
];
const IMPORT_DOCS_URL = 'https://docs.n8n.io/workflows/export-import/';

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'";

const MIT_LICENSE = `MIT License

Copyright (c) n8n Automation Portfolio contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const STYLE_CSS = `:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.6; color: #1a202c; background: #f7f8fa; }
a { color: #1f5fa8; }
a:focus-visible { outline: 3px solid #1f5fa8; outline-offset: 2px; }
header, main, footer { max-width: 62rem; margin: 0 auto; padding: 1.5rem 1rem; }
header { padding-top: 2.5rem; }
h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 0.5rem; }
h2 { font-size: 1.35rem; margin: 2rem 0 0.75rem; }
h3 { font-size: 1.1rem; margin: 0 0 0.5rem; }
.lead { font-size: 1.1rem; color: #2d3748; max-width: 46rem; }
.cards { display: grid; gap: 1.25rem; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); list-style: none; padding: 0; margin: 0; }
.card { background: #ffffff; border: 1px solid #d9dee5; border-radius: 10px; padding: 1rem; display: flex; flex-direction: column; gap: 0.5rem; }
.card img, .diagram { width: 100%; height: auto; background: #ffffff; border: 1px solid #e3e7ec; border-radius: 6px; }
.tags { display: flex; flex-wrap: wrap; gap: 0.35rem; list-style: none; padding: 0; margin: 0; }
.tags li { background: #e8eef7; color: #1a3a63; border-radius: 999px; padding: 0.1rem 0.6rem; font-size: 0.85rem; }
.button { display: inline-block; background: #1f5fa8; color: #ffffff; padding: 0.55rem 1rem; border-radius: 6px; text-decoration: none; font-weight: 600; }
.button:focus-visible { outline: 3px solid #1a202c; outline-offset: 2px; }
.muted { color: #4a5568; font-size: 0.9rem; }
footer { border-top: 1px solid #d9dee5; margin-top: 2rem; }
`;

function list(tag: 'ul' | 'ol', items: string[]): string {
  return `<${tag}>${items.map((item) => `<li>${escapeText(item)}</li>`).join('')}</${tag}>`;
}

function tags(items: string[]): string {
  return items.length === 0
    ? ''
    : `<ul class="tags" aria-label="Required services">${items.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>`;
}

function page(title: string, stylePath: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<link rel="stylesheet" href="${stylePath}">
</head>
<body>
${body}
</body>
</html>
`;
}

function renderIndex(manifest: PortfolioManifest, entries: SiteEntry[]): string {
  const cards = entries.map(({ meta, workflow }) => {
    const base = `workflows/${meta.slug}`;
    return `<li class="card">
<a href="${base}/index.html"><img src="${base}/diagram.svg" alt="${escapeText(describeWorkflow(workflow))}" loading="lazy"></a>
<h3><a href="${base}/index.html">${escapeText(meta.title)}</a></h3>
<p>${escapeText(meta.summary)}</p>
${tags(meta.requiredCredentials)}
</li>`;
  });
  const body = `<header>
<h1>${escapeText(manifest.title)}</h1>
<p class="lead">${escapeText(manifest.introEn)}</p>
<p class="muted">Version ${escapeText(manifest.version)}</p>
</header>
<main>
<section aria-labelledby="de"><h2 id="de" lang="de">Kurz auf Deutsch</h2>
<p lang="de">${escapeText(manifest.summaryDe)}</p></section>
<section aria-labelledby="wf"><h2 id="wf">Workflows</h2>
${entries.length === 0 ? '<p>No workflows published yet.</p>' : `<ul class="cards">${cards.join('\n')}</ul>`}
</section>
</main>
<footer><p class="muted">Static page, no scripts, no tracking. Workflows are sanitized before publishing.</p></footer>`;
  return page(manifest.title, 'style.css', body);
}

function renderDetail(manifest: PortfolioManifest, { meta, workflow }: SiteEntry): string {
  const credentials =
    meta.requiredCredentials.length === 0
      ? '<p>No credentials required.</p>'
      : list('ul', meta.requiredCredentials);
  const body = `<header>
<p><a href="../../index.html">&larr; ${escapeText(manifest.title)}</a></p>
<h1>${escapeText(meta.title)}</h1>
<p class="lead">${escapeText(meta.summary)}</p>
</header>
<main>
<img class="diagram" src="diagram.svg" alt="${escapeText(describeWorkflow(workflow))}">
<h2>Problem</h2>
<p>${escapeText(meta.problem)}</p>
<h2>Solution</h2>
<p>${escapeText(meta.solution)}</p>
<h2>How it works</h2>
${list('ol', meta.steps)}
<h2>Setup</h2>
${list('ol', meta.setup)}
<h2>Required credentials</h2>
${credentials}
<h2>Download</h2>
<p><a class="button" href="workflow.json" download>Download workflow.json</a></p>
<p>In n8n, choose &ldquo;Import from File&rdquo; and select the downloaded file, then create the credentials listed above. See the <a href="${IMPORT_DOCS_URL}">n8n documentation</a>.</p>
</main>`;
  return page(`${meta.title} – ${manifest.title}`, '../../style.css', body);
}

function renderReadme(manifest: PortfolioManifest, entries: SiteEntry[]): string {
  const sections = entries.map(({ meta, workflow }) => {
    const base = `workflows/${meta.slug}`;
    const credentials =
      meta.requiredCredentials.length === 0
        ? ''
        : `\nRequired services: ${meta.requiredCredentials.map(escapeMarkdown).join(', ')}\n`;
    return `### [${escapeMarkdown(meta.title)}](${base}/index.html)

![${escapeMarkdown(describeWorkflow(workflow))}](${base}/diagram.svg)

${escapeMarkdown(meta.summary)}
${credentials}
[Download workflow.json](${base}/workflow.json)
`;
  });
  return `# ${escapeMarkdown(manifest.title)}

${escapeMarkdown(manifest.introEn)}

Version ${escapeMarkdown(manifest.version)}

## Kurz auf Deutsch

${escapeMarkdown(manifest.summaryDe)}

## Workflows

${entries.length === 0 ? 'No workflows published yet.\n' : sections.join('\n')}
## Import

In n8n, choose "Import from File" and select a downloaded \`workflow.json\`
([documentation](${IMPORT_DOCS_URL})).
`;
}

/**
 * Erzeugt den ganzen Schaufenster-Baum als Zuordnung Pfad → Inhalt (nur Text). Reine,
 * deterministische Funktion: gleiche Eingabe, gleiche Ausgabe, keine Zeitstempel.
 */
export function renderSite(
  manifest: PortfolioManifest,
  entries: SiteEntry[],
  changelog = '# Changelog\n',
): Map<string, string> {
  const files = new Map<string, string>();
  files.set('index.html', renderIndex(manifest, entries));
  files.set('style.css', STYLE_CSS);
  files.set('README.md', renderReadme(manifest, entries));
  files.set('CHANGELOG.md', changelog);
  files.set('LICENSE', MIT_LICENSE);
  files.set('.nojekyll', '');
  for (const entry of entries) {
    const base = `workflows/${entry.meta.slug}`;
    files.set(`${base}/index.html`, renderDetail(manifest, entry));
    files.set(`${base}/diagram.svg`, renderWorkflowSvg(entry.workflow));
    files.set(`${base}/workflow.json`, `${JSON.stringify(entry.workflow, null, 2)}\n`);
  }
  return files;
}
