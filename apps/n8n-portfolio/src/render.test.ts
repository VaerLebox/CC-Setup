import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BuildError, buildShowcase, renderPortfolio, verifyOutput } from './build.js';
import { checkPortfolio } from './check-files.js';
import { escapeMarkdown, escapeText, stripUnsafeChars, truncate } from './escape.js';
import { CONTENT_SECURITY_POLICY, renderSite } from './render-site.js';
import type { SiteEntry } from './render-site.js';
import { renderWorkflowSvg } from './render-svg.js';
import type { PortfolioManifest, SanitizedNode, SanitizedWorkflow } from './types.js';

const demoRoot = path.resolve(import.meta.dirname, '..', 'fixtures', 'demo');
const EVIL = `<script>alert("x")</script> & 'q' ‮\u0000evil`;

function node(name: string, type: string, x: number, y: number, extra = {}): SanitizedNode {
  return { id: name, name, type, typeVersion: 1, position: [x, y], parameters: {}, ...extra };
}

function workflow(nodes: SanitizedNode[], connections: Record<string, unknown> = {}) {
  return { name: 'WF', nodes, connections, settings: {} } satisfies SanitizedWorkflow;
}

function evilEntry(): SiteEntry {
  return {
    meta: {
      slug: 'evil',
      title: EVIL,
      summary: EVIL,
      problem: EVIL,
      solution: EVIL,
      steps: [EVIL],
      setup: [EVIL],
      requiredCredentials: [EVIL],
      origin: 'new',
      allowedValues: [],
    },
    workflow: workflow([node(EVIL, EVIL, 0, 0)]),
  };
}

const manifest: PortfolioManifest = {
  version: '1.0.0',
  title: EVIL,
  introEn: EVIL,
  summaryDe: EVIL,
  workflows: ['evil'],
};

describe('escape', () => {
  it('escapes HTML metacharacters and quotes', () => {
    expect(escapeText(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });

  it('strips control and bidi characters', () => {
    expect(stripUnsafeChars('a\u0000b‮c​d\u0007e﻿')).toBe('abcde');
    expect(escapeText('x⁦y')).toBe('xy');
  });

  it('keeps tabs and newlines in text', () => {
    expect(escapeText('a\tb\nc')).toBe('a\tb\nc');
  });

  it('escapes markdown specials on one line', () => {
    expect(escapeMarkdown('# <b>x</b> [l](u)\n`c`')).toBe(
      '\\# \\<b\\>x\\</b\\> \\[l\\]\\(u\\) \\`c\\`',
    );
  });

  it('truncates by code points', () => {
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 4)).toBe('abc');
    expect(truncate('😀😀😀', 2)).toBe('😀…');
  });
});

describe('renderWorkflowSvg', () => {
  const wf = workflow(
    [
      node('Hook', 'n8n-nodes-base.webhook', 0, 0),
      node('Ask', '@n8n/n8n-nodes-langchain.agent', 300, 100),
      node('Call', 'n8n-nodes-base.httpRequest', 600, 0, { disabled: true }),
      node('Pick', 'n8n-nodes-base.if', 900, 0),
      node('Chat', 'n8n-nodes-base.slack', 1200, 0),
      node('Note', 'n8n-nodes-base.stickyNote', -50, -150, {
        parameters: { width: 500, height: 100 },
      }),
      node('Dflt', 'n8n-nodes-base.stickyNote', 0, 300, { parameters: { width: -1 } }),
    ],
    {
      Hook: { main: [[{ node: 'Ask', type: 'main', index: 0 }]] },
      Ask: { main: [[{ node: 'Call', type: 'main', index: 0 }, { node: 'Missing' }]] },
      Call: 'garbage',
      Pick: { main: 'garbage' },
      Ghost: { main: [[{ node: 'Hook' }]] },
    },
  );

  it('draws nodes, curves, sticky notes and fits the viewBox', () => {
    const svg = renderWorkflowSvg(wf);
    expect(
      svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-82 -182 1482 674"'),
    ).toBe(true);
    expect(svg.match(/<path d="M[^"]* C/g)).toHaveLength(2);
    expect(svg.match(/fill="#fff6d6"/g)).toHaveLength(2);
    expect(svg).toContain('opacity="0.5"');
    expect(svg).toContain('>webhook<');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('<title id="t">WF</title>');
  });

  it('matches the stored snapshot for a fixed fixture', () => {
    expect(renderWorkflowSvg(wf)).toMatchSnapshot();
  });

  it('is deterministic', () => {
    expect(renderWorkflowSvg(wf)).toBe(renderWorkflowSvg(wf));
  });

  it('handles an empty workflow', () => {
    expect(renderWorkflowSvg(workflow([]))).toContain('viewBox="-32 -32 232 120"');
  });

  it('escapes every workflow-derived text', () => {
    const svg = renderWorkflowSvg({ ...workflow([node(EVIL, EVIL, 0, 0)]), name: EVIL });
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('‮');
    expect(svg).not.toContain('\u0000');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toMatch(/foreignObject|javascript:|href=/i);
  });
});

describe('renderSite', () => {
  const files = renderSite(manifest, [evilEntry()], '# Changelog\n');

  it('emits the full tree with relative links', () => {
    expect([...files.keys()].sort()).toEqual([
      '.nojekyll',
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
      'index.html',
      'style.css',
      'workflows/evil/diagram.svg',
      'workflows/evil/index.html',
      'workflows/evil/workflow.json',
    ]);
    const index = files.get('index.html') ?? '';
    expect(index).toContain('href="workflows/evil/index.html"');
    expect(index).toContain('src="workflows/evil/diagram.svg"');
    const detail = files.get('workflows/evil/index.html') ?? '';
    expect(detail).toContain('href="../../style.css"');
    expect(detail).toContain('href="workflow.json" download');
    expect(detail).toContain('Import from File');
    expect(files.get('LICENSE')).toContain('MIT License');
  });

  it('sets the CSP and loads no scripts', () => {
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'",
    );
    for (const name of ['index.html', 'workflows/evil/index.html']) {
      const html = files.get(name) ?? '';
      expect(html).toContain(`content="${CONTENT_SECURITY_POLICY}"`);
      expect(html).not.toMatch(/<script|\son[a-z]+=/i);
    }
  });

  it('escapes hostile text in HTML and Markdown', () => {
    for (const name of ['index.html', 'workflows/evil/index.html', 'README.md']) {
      const text = files.get(name) ?? '';
      expect(text).not.toContain('<script>');
      expect(text).not.toContain('‮');
      expect(text).not.toContain('\u0000');
    }
    expect(files.get('index.html')).toContain('&lt;script&gt;alert(&quot;x&quot;)');
    expect(files.get('README.md')).toContain('\\<script\\>');
  });

  it('shows empty states and "no credentials"', () => {
    const empty = renderSite({ ...manifest, workflows: [] }, []);
    expect(empty.get('index.html')).toContain('No workflows published yet.');
    expect(empty.get('README.md')).toContain('No workflows published yet.');
    expect(empty.get('CHANGELOG.md')).toBe('# Changelog\n');
    const entry = evilEntry();
    entry.meta.requiredCredentials = [];
    const none = renderSite(manifest, [entry]);
    expect(none.get('workflows/evil/index.html')).toContain('No credentials required.');
  });

  it('is deterministic', () => {
    expect([...renderSite(manifest, [evilEntry()], '# Changelog\n')]).toEqual([...files]);
  });
});

describe('verifyOutput', () => {
  const clean = new Map([['index.html', '<p>ok</p>']]);

  it('accepts clean output and allowlisted URLs', () => {
    expect(verifyOutput(clean, [])).toEqual([]);
    const withDocs = new Map([['a.md', '[d](https://docs.n8n.io/workflows/export-import/)']]);
    expect(verifyOutput(withDocs, [])).toEqual([]);
  });

  it.each([
    ['<script>', 'script element'],
    ['<p onclick="x()">', 'event handler'],
    ['<a href="javascript:x">', 'javascript:'],
    ['<img src="data:image/png;base64,AA">', 'data: URL'],
    ['<foreignObject>', 'foreignObject'],
  ])('rejects %s in html', (markup, label) => {
    const problems = verifyOutput(new Map([['x.html', markup]]), []);
    expect(problems.join()).toContain(label);
  });

  it('rejects unlisted absolute URLs and secrets in any file', () => {
    expect(verifyOutput(new Map([['x.html', '<a href="https://evil.test/x">']]), [])).toHaveLength(
      1,
    );
    const leaks = verifyOutput(new Map([['README.md', 'mail me: jane@corp.test']]), []);
    expect(leaks.join()).toContain('email');
  });

  it('finds an email that Markdown escaping hides (corp\\.test)', () => {
    const entry = evilEntry();
    entry.meta.summary = 'Contact jane@corp.test for help';
    const files = renderSite({ ...manifest, title: 'T', introEn: 'I', summaryDe: 'S' }, [entry]);
    expect(files.get('README.md')).toContain('corp\\.test');
    const problems = verifyOutput(files, [entry]);
    expect(problems.filter((p) => p.startsWith('README.md:') && p.includes('email'))).toHaveLength(
      1,
    );
  });

  it('does not mistake JSON escapes in code for UNC paths, but still finds real paths', () => {
    const entry = evilEntry();
    const code = (jsCode: string): string =>
      JSON.stringify({ ...entry.workflow, nodes: [{ parameters: { jsCode } }] });
    const name = 'workflows/evil/workflow.json';
    const escapes = code("const a = 'x\\nstream\\nend'; const r = /\\bset\\b/;");
    expect(escapes).toContain('\\\\nstream\\\\n');
    const clean = verifyOutput(new Map([[name, escapes]]), [entry]);
    expect(clean.filter((p) => p.includes('local-path'))).toEqual([]);
    const realPaths = ['/home/jane/x', 'C:\\Users\\jane\\x', '\\\\server\\share'];
    for (const realPath of realPaths) {
      const real = verifyOutput(new Map([[name, code(`const p = "${realPath}";`)]]), [entry]);
      const hits = real.filter((p) => p.includes('local-path'));
      expect(hits, realPath).not.toHaveLength(0);
      expect(hits.join(), realPath).toContain('nodes[0].parameters.jsCode');
    }
  });

  it('runs checkWorkflow on every workflow.json', () => {
    const entry = evilEntry();
    const bad = JSON.stringify({ ...entry.workflow, pinData: {} });
    const problems = verifyOutput(new Map([['workflows/evil/workflow.json', bad]]), [entry]);
    expect(problems.join()).toContain('unknown-field');
  });
});

describe('build', () => {
  it('the demo portfolio passes the check from #36', () => {
    const report = checkPortfolio(demoRoot);
    expect(report).toEqual({ findings: [], errors: [] });
  });

  it('renders the demo portfolio', () => {
    const files = renderPortfolio(demoRoot);
    expect(files.get('index.html')).toContain('Order alerts (demo)');
    expect(files.get('workflows/demo-order-alerts/diagram.svg')).toContain('<svg');
  });

  it('writes a byte-identical tree on every run and replaces old output', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-'));
    try {
      const out = path.join(dir, 'out');
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'stale.txt'), 'old');
      const first = buildShowcase(demoRoot, out);
      const snapshot = first.map((file) => fs.readFileSync(path.join(out, file), 'utf8'));
      buildShowcase(demoRoot, out);
      expect(first.map((file) => fs.readFileSync(path.join(out, file), 'utf8'))).toEqual(snapshot);
      expect(fs.existsSync(path.join(out, 'stale.txt'))).toBe(false);
      expect(first).toContain('workflows/demo-order-alerts/workflow.json');
      expect(first).toContain('.nojekyll');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds the real package with the released workflows', () => {
    const files = renderPortfolio(path.resolve(import.meta.dirname, '..'));
    expect(files.get('index.html')).not.toContain('No workflows published yet.');
    expect(files.has('workflows/invoice-extraction-from-emails/workflow.json')).toBe(true);
    expect(files.has('workflows/customer-message-classification/workflow.json')).toBe(true);
  });

  it('fails on check findings in the input', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-bad-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'portfolio.json'),
        JSON.stringify({
          version: '1.0.0',
          title: 't',
          introEn: 'contact jane@corp.test',
          summaryDe: 'x',
          workflows: [],
        }),
      );
      expect(() => renderPortfolio(dir)).toThrow(BuildError);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when the output verification finds problems', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-url-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'portfolio.json'),
        JSON.stringify({
          version: '1.0.0',
          title: 't',
          introEn: 'see https://github.com/x/y',
          summaryDe: 'x',
          workflows: [],
        }),
      );
      expect(() => renderPortfolio(dir)).toThrow(BuildError);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
