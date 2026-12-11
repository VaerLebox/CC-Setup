import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let outDir = '';
let html = '';

beforeAll(async () => {
  outDir = await mkdtemp(path.join(tmpdir(), 'dashboard-ui-'));
  await build({
    configFile: path.join(appDir, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
  });
  html = await readFile(path.join(outDir, 'index.html'), 'utf8');
});

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

describe('built index.html (CSP from #10, threat I-6)', () => {
  it('has no inline script or style and no style attribute', () => {
    for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
      expect(match[1]).toMatch(/\ssrc="/);
    }
    expect(html).not.toMatch(/<script\b[^>]*>(?!\s*<\/script>)/i);
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
  });

  it('references only local files', () => {
    const refs = [...html.matchAll(/\s(?:src|href)="([^"]*)"/gi)].map((m) => m[1] ?? '');
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      expect(ref).not.toMatch(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i);
    }
  });

  it('emits script and stylesheet as separate files', async () => {
    const files = await readdir(path.join(outDir, 'assets'));
    expect(files.some((f) => f.endsWith('.js'))).toBe(true);
    expect(files.some((f) => f.endsWith('.css'))).toBe(true);
  });
});

describe('vite.config', () => {
  it('sets neither server.host nor preview.host', async () => {
    const source = await readFile(path.join(appDir, 'vite.config.ts'), 'utf8');
    const code = source.replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toMatch(/\bhost\b/);
  });
});
