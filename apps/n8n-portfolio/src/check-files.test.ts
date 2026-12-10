import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPortfolio, formatReport, runCheck } from './check-files.js';
import { makePng, metadataChunks } from './png.test-helper.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Synthetisch und zusammengesetzt, damit kein Secret-Scanner die Testdatei meldet.
const FAKE_OPENAI = ['sk', '-test-FAKE', 'NOTREAL1234567890'].join('');

const manifest = (workflows: string[] = []): unknown => ({
  version: '1.0.0',
  workflows,
});

const meta = (slug: string, extra: Record<string, unknown> = {}): unknown => ({
  slug,
  requiredCredentials: [],
  origin: 'new',
  allowedValues: [],
  ...extra,
});

const workflow = (parameters: Record<string, unknown> = {}): unknown => ({
  name: 'Demo',
  nodes: [
    {
      id: 'n1',
      name: 'Node',
      type: 'n8n-nodes-base.set',
      typeVersion: 1,
      position: [0, 0],
      parameters,
    },
  ],
  connections: {},
  settings: { executionOrder: 'v1' },
});

let root = '';

function write(relative: string, content: unknown): void {
  const file = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof content === 'string' || Buffer.isBuffer(content)
      ? content
      : `${JSON.stringify(content, null, 2)}\n`,
  );
}

const PNG = makePng();

function rootReadme(slugs: string[]): string {
  const rows = slugs.map(
    (slug) => `[${slug}](workflows/${slug}) ![shot](workflows/${slug}/screenshot.png)`,
  );
  return ['# Showcase', '', ...rows, ''].join('\n');
}

/** Schreibt Wurzel-README und Lizenz des Schaufensters. */
function writeShowcase(slugs: string[] = []): void {
  write('showcase/README.md', rootReadme(slugs));
  write('showcase/LICENSE', 'MIT License\n');
}

function writeWorkflow(slug: string, parameters: Record<string, unknown> = {}): void {
  write(`workflows/${slug}/workflow.json`, workflow(parameters));
  write(`workflows/${slug}/meta.json`, meta(slug));
  write(`workflows/${slug}/README.md`, `# ${slug}\n`);
  write(`workflows/${slug}/screenshot.png`, PNG);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-check-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('checkPortfolio', () => {
  it('rejects a portfolio without any workflow', () => {
    write('portfolio.json', manifest());
    writeShowcase();
    expect(checkPortfolio(root).errors).toEqual([
      'portfolio.json: portfolio.json: "workflows" needs at least 1 entries.',
    ]);
  });

  it('passes an empty workflows folder and a clean workflow', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    fs.mkdirSync(path.join(root, 'workflows'), { recursive: true });
    writeWorkflow('demo', { url: 'https://api.example.com/v1' });
    write('CHANGELOG.md', '## 1.0.0\n- First release\n');
    expect(checkPortfolio(root)).toEqual({ findings: [], errors: [] });
  });

  it('reports a missing or invalid portfolio.json', () => {
    expect(checkPortfolio(root).errors).toEqual(['portfolio.json: could not be read.']);
    write('portfolio.json', '{ not json');
    expect(checkPortfolio(root).errors).toEqual(['portfolio.json: is not valid JSON.']);
    write('portfolio.json', { version: 'x' });
    expect(checkPortfolio(root).errors[0]).toMatch(/^portfolio\.json: /);
  });

  it('reports a finding in portfolio.json', () => {
    write('portfolio.json', { ...(manifest() as object), version: `key ${FAKE_OPENAI}` });
    const { findings, errors } = checkPortfolio(root);
    expect(findings.filter((item) => item.file === 'portfolio.json')).toEqual([]);
    expect(errors).toContain('portfolio.json: portfolio.json: "version" must be a SemVer version.');
    expect(JSON.stringify(errors)).not.toContain(FAKE_OPENAI);
  });

  it('reports a finding in meta.json (not in the allowed value itself)', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo', { mail: 'someone@company.test' });
    write(
      'workflows/demo/meta.json',
      meta('demo', {
        allowedValues: [
          {
            path: 'nodes[0].parameters.mail',
            value: 'someone@company.test',
            reason: 'Write to jane@company.test',
          },
        ],
      }),
    );
    const { findings, errors } = checkPortfolio(root);
    expect(errors).toEqual([]);
    expect(findings.map((item) => `${item.file} ${item.path} ${item.kind}`)).toEqual([
      'workflows/demo/meta.json allowedValues[0].reason email',
    ]);
  });

  it('reports findings in workflow.json and CHANGELOG.md', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo', { url: 'http://localhost:5678' });
    write('CHANGELOG.md', `## 1.0.0\n${FAKE_OPENAI}\n`);
    const found = checkPortfolio(root).findings.map((item) => `${item.file} ${item.path}`);
    expect(found).toEqual(
      expect.arrayContaining([
        'workflows/demo/workflow.json nodes[0].parameters.url',
        'CHANGELOG.md line 2',
      ]),
    );
  });

  it('reports invalid workflow.json and meta.json', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    write('workflows/demo/workflow.json', '{ broken');
    write('workflows/demo/meta.json', { slug: 'other' });
    const { errors } = checkPortfolio(root);
    expect(errors).toEqual(
      expect.arrayContaining([
        'workflows/demo/workflow.json: is not valid JSON.',
        'workflows/demo/meta.json: meta.json: "slug" must equal the folder name.',
      ]),
    );
  });

  it.each(['workflow.json', 'meta.json', 'README.md', 'screenshot.png'])(
    'reports a missing %s as missing-file',
    (name) => {
      write('portfolio.json', manifest(['demo']));
      writeShowcase(['demo']);
      writeWorkflow('demo');
      fs.rmSync(path.join(root, 'workflows', 'demo', name));
      const missing = checkPortfolio(root).findings.filter((item) => item.kind === 'missing-file');
      expect(missing.map((item) => item.file)).toEqual([`workflows/demo/${name}`]);
    },
  );

  it('runs checkPng on every screenshot.png', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    expect(checkPortfolio(root).findings).toEqual([]);
    write('workflows/demo/screenshot.png', makePng({ extra: metadataChunks() }));
    const findings = checkPortfolio(root).findings;
    expect(findings.map((item) => [item.file, item.kind, item.excerpt])).toEqual(
      ['tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP', 'tIME'].map((type) => [
        'workflows/demo/screenshot.png',
        'image-metadata',
        type,
      ]),
    );
    write('workflows/demo/screenshot.png', makePng({ width: 100 }));
    expect(checkPortfolio(root).findings.map((item) => item.kind)).toEqual(['image-size']);
    write('workflows/demo/screenshot.png', Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(checkPortfolio(root).findings.map((item) => item.kind)).toEqual(['image-format']);
  });

  it.each(['README.md', 'LICENSE'])('reports a missing showcase/%s as missing-file', (name) => {
    write('portfolio.json', manifest());
    writeShowcase();
    fs.rmSync(path.join(root, 'showcase', name));
    const missing = checkPortfolio(root).findings.filter((item) => item.kind === 'missing-file');
    expect(missing.map((item) => item.file)).toEqual([`showcase/${name}`]);
  });

  it('reports a missing showcase folder', () => {
    write('portfolio.json', manifest());
    const missing = checkPortfolio(root).findings.filter((item) => item.kind === 'missing-file');
    expect(missing.map((item) => item.file)).toEqual(['showcase/README.md', 'showcase/LICENSE']);
  });

  it('reports mismatches between portfolio.json and the folders', () => {
    write('portfolio.json', manifest(['listed']));
    writeShowcase(['listed']);
    writeWorkflow('unlisted');
    const { errors } = checkPortfolio(root);
    expect(errors).toEqual(
      expect.arrayContaining([
        'portfolio.json: workflow folder "listed" does not exist.',
        'workflows/unlisted: is not listed in portfolio.json.',
      ]),
    );
  });

  it('reports unexpected files and masks odd names', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    write('workflows/demo/raw-export.json', '{}');
    write('workflows/README.md', 'x');
    write('showcase/index.html', '<p>x</p>');
    write(`workflows/Bad Name ${FAKE_OPENAI}/x.json`, '{}');
    const unexpected = checkPortfolio(root).findings.filter(
      (item) => item.kind === 'unexpected-file',
    );
    const found = unexpected.map((item) => `${item.file} ${item.excerpt}`);
    expect(found).toContain('workflows/demo raw-…(15)');
    expect(found).toContain('workflows READ…(9)');
    expect(found).toContain('showcase inde…(10)');
    expect(found.some((line) => line.startsWith('workflows Bad?…('))).toBe(true);
    expect(JSON.stringify(unexpected)).not.toContain(FAKE_OPENAI);
  });

  it('reports too large files without reading them', () => {
    write('portfolio.json', manifest());
    writeShowcase();
    write('CHANGELOG.md', 'a '.repeat(600_000));
    expect(checkPortfolio(root).findings).toEqual([
      { file: 'CHANGELOG.md', kind: 'too-large', path: '', excerpt: 'file' },
    ]);
  });

  it('rejects a directory where a file is expected', () => {
    fs.mkdirSync(path.join(root, 'portfolio.json'));
    expect(checkPortfolio(root).errors).toEqual(['portfolio.json: is not a regular file.']);
  });

  it('rejects symbolic links', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    fs.mkdirSync(path.join(root, 'workflows'));
    write('outside/workflow.json', workflow());
    write('outside/meta.json', meta('demo'));
    try {
      fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'workflows', 'demo'));
    } catch {
      return; // Symlinks sind auf diesem System nicht erlaubt (z. B. Windows ohne Rechte).
    }
    const unexpected = checkPortfolio(root).findings.filter(
      (item) => item.kind === 'unexpected-file',
    );
    expect(unexpected.map((item) => `${item.file} ${item.excerpt}`)).toContain(
      'workflows demo…(4)',
    );
  });

  it('rejects a symbolic link to a regular file', () => {
    write('real.json', manifest());
    try {
      fs.symlinkSync(path.join(root, 'real.json'), path.join(root, 'portfolio.json'));
    } catch {
      return; // Symlinks sind auf diesem System nicht erlaubt.
    }
    expect(checkPortfolio(root).errors).toEqual(['portfolio.json: is not a regular file.']);
  });

  it('reports a dangling CHANGELOG.md symlink instead of skipping it', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    try {
      fs.symlinkSync(path.join(root, 'missing.md'), path.join(root, 'CHANGELOG.md'));
    } catch {
      return; // Symlinks sind auf diesem System nicht erlaubt.
    }
    expect(checkPortfolio(root).errors).toEqual(['CHANGELOG.md: is not a regular file.']);
  });

  it('reports a dangling optional symlink even where O_NOFOLLOW is missing (Windows)', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    try {
      fs.symlinkSync(path.join(root, 'missing.md'), path.join(root, 'CHANGELOG.md'));
    } catch {
      return; // Symlinks sind auf diesem System nicht erlaubt.
    }
    // Windows simulieren: O_NOFOLLOW aus den Open-Flags entfernen.
    const realOpen = fs.openSync.bind(fs);
    const spy = vi
      .spyOn(fs, 'openSync')
      .mockImplementation((file, flags, mode) =>
        realOpen(file, Number(flags) & ~fs.constants.O_NOFOLLOW, mode),
      );
    try {
      expect(checkPortfolio(root).errors).toEqual(['CHANGELOG.md: is not a regular file.']);
    } finally {
      spy.mockRestore();
    }
  });

  // Windows kennt keine echten FIFOs (auch ein mkfifo aus Git Bash legt keinen an),
  // das Szenario kann dort nicht entstehen.
  it.skipIf(process.platform === 'win32')(
    'rejects a FIFO as portfolio.json instead of blocking',
    () => {
      try {
        execFileSync('mkfifo', [path.join(root, 'portfolio.json')]);
      } catch {
        return; // mkfifo gibt es auf diesem System (z. B. Windows) nicht.
      }
      expect(checkPortfolio(root).errors).toEqual(['portfolio.json: is not a regular file.']);
    },
  );
});

describe('runCheck and output', () => {
  it('returns 0 and prints OK for a clean portfolio', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo');
    const lines: string[] = [];
    expect(runCheck(root, (line) => lines.push(line))).toBe(0);
    expect(lines).toEqual(['check: OK']);
  });

  it('returns 1 and prints only masked findings with JSON paths', () => {
    write('portfolio.json', manifest(['demo']));
    writeShowcase(['demo']);
    writeWorkflow('demo', { token: FAKE_OPENAI, mail: 'someone@company.test' });
    write('workflows/demo/README.md', `# demo\nUse ${FAKE_OPENAI}\n`);
    write('CHANGELOG.md', `## 1.0.0\nsomeone@company.test\n`);
    const lines: string[] = [];
    expect(runCheck(root, (line) => lines.push(line))).toBe(1);
    const output = lines.join('\n');
    expect(output).toContain(
      'FINDING workflows/demo/workflow.json nodes[0].parameters.token secret-pattern sk-t…(',
    );
    expect(output).toContain('FINDING workflows/demo/README.md line 2 secret-pattern');
    expect(output).toContain('FINDING CHANGELOG.md line 2 email some…(20)');
    expect(output).toMatch(/check: FAILED \(\d+ problems\)/);
    expect(output).not.toContain(FAKE_OPENAI);
    expect(output).not.toContain('someone@company.test');
  });

  it('prints errors without file contents', () => {
    write('portfolio.json', `{ "secret": "${FAKE_OPENAI}" `);
    writeShowcase();
    const lines = formatReport(checkPortfolio(root));
    expect(lines).toEqual([
      'ERROR portfolio.json: is not valid JSON.',
      'check: FAILED (1 problems)',
    ]);
  });

  it('formats a root-level finding', () => {
    const lines = formatReport({
      findings: [{ file: 'a.json', kind: 'too-large', path: '', excerpt: 'file' }],
      errors: [],
    });
    expect(lines[0]).toBe('FINDING a.json (root) too-large file');
  });
});

describe('this repository', () => {
  it('passes the check (wired into pnpm verify through the test task)', () => {
    const report = checkPortfolio(packageRoot);
    expect(formatReport(report)).toEqual(['check: OK']);
  });
});
