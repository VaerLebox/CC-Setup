import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOWED_PNG_CHUNKS } from './png.js';
import { PNG_SIGNATURE, chunk, ihdr, makePng, metadataChunks } from './png.test-helper.js';

// Jeder Test startet mehrere git-/node-Prozesse; auf Windows-CI dauert das deutlich
// laenger als die 5000 ms Standard (#185). Gilt nur fuer diese Datei.
vi.setConfig({ testTimeout: 60_000 });

const scriptPath = path.resolve(import.meta.dirname, '..', 'publish', 'assemble-release.mjs');
const BOT_NAME = 'github-actions[bot]';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';
const OTHER = ['-c', 'user.name=x', '-c', 'user.email=x@example.invalid'];

let tmp: string;
let clone: string;
let artifact: string;
let bundle: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function runScript(version = '1.0.0') {
  const result = spawnSync(
    'node',
    [scriptPath, '--artifact', artifact, '--repo', clone, '--version', version, '--bundle', bundle],
    { encoding: 'utf8' },
  );
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

function writeArtifact(files: Record<string, string | Buffer>): void {
  fs.rmSync(artifact, { recursive: true, force: true });
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(artifact, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

const GOOD = {
  'README.md': '# showcase',
  LICENSE: 'MIT',
  'CHANGELOG.md': '# changes',
  'workflows/a-b/workflow.json': '{}',
  'workflows/a-b/README.md': '# a',
  'workflows/a-b/screenshot.png': makePng({ width: 20, height: 10 }),
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-test-'));
  clone = path.join(tmp, 'clone');
  artifact = path.join(tmp, 'artifact');
  bundle = path.join(tmp, 'out', 'release.bundle');
  // An empty public repo, cloned anonymously (the first release has no parent).
  const remote = path.join(tmp, 'remote.git');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  git(tmp, 'clone', '-q', remote, clone);
  writeArtifact(GOOD);
}, 30_000);

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('assemble-release script', () => {
  it('makes exactly one bot commit "release: vX.Y.Z" and a bundle of it', () => {
    const { code, out } = runScript('1.0.0');
    expect(out).toContain('bundled');
    expect(code).toBe(0);
    const log = git(clone, 'log', '-1', '--format=%an|%ae|%cn|%ce|%B', 'release-candidate');
    expect(log.trim()).toBe(`${BOT_NAME}|${BOT_EMAIL}|${BOT_NAME}|${BOT_EMAIL}|release: v1.0.0`);
    expect(git(clone, 'rev-list', '--count', 'release-candidate').trim()).toBe('1');
    expect(git(clone, 'tag', '--list')).toBe('');
    git(clone, 'bundle', 'verify', bundle);
    const tree = git(clone, 'ls-tree', '-r', '--full-tree', 'release-candidate');
    const lines = tree.split('\n').filter(Boolean);
    expect(lines.every((line) => line.startsWith('100644 '))).toBe(true);
    expect(tree).toContain('workflows/a-b/screenshot.png');
  });

  it('puts the commit on top of the current main and drops old content', () => {
    fs.writeFileSync(path.join(clone, 'old.md'), 'old');
    git(clone, ...OTHER, 'add', '--all');
    git(clone, ...OTHER, 'commit', '-qm', 'base');
    const base = git(clone, 'rev-parse', 'HEAD').trim();
    expect(runScript('1.1.0').code).toBe(0);
    expect(git(clone, 'rev-parse', 'release-candidate^').trim()).toBe(base);
    expect(git(clone, 'ls-tree', '-r', '--name-only', 'release-candidate')).not.toContain('old.md');
  });

  it('aborts when the tag already exists', () => {
    git(clone, ...OTHER, 'commit', '-qm', 'b', '--allow-empty');
    git(clone, 'tag', 'v1.0.0');
    const { code, out } = runScript('1.0.0');
    expect(code).toBe(1);
    expect(out).toContain('already exists');
    expect(fs.existsSync(bundle)).toBe(false);
  });

  it('aborts on a bad version', () => {
    expect(runScript('1.0').out).toContain('not X.Y.Z');
    expect(runScript('1.0.0; rm -rf /').code).toBe(1);
    expect(fs.existsSync(bundle)).toBe(false);
  });

  it('aborts on missing arguments', () => {
    const result = spawnSync('node', [scriptPath, '--repo', clone], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing --artifact');
  });
});

describe('assemble-release artifact checks (artifact is data only)', () => {
  function expectRejected(message: string): void {
    const { code, out } = runScript('2.0.0');
    expect(code).toBe(1);
    expect(out).toContain(message);
    expect(fs.existsSync(bundle)).toBe(false);
    expect(git(clone, 'branch', '--list', 'release-candidate')).toBe('');
  }

  it('rejects files outside the showcase file set', () => {
    for (const extra of ['run.js', 'extra.md', 'workflows/a-b/meta.json', 'index.html']) {
      writeArtifact({ ...GOOD, [extra]: 'x' });
      expectRejected('showcase file set');
    }
  });

  it('rejects symlinks', () => {
    writeArtifact(GOOD);
    fs.symlinkSync('/etc/passwd', path.join(artifact, 'link.md'));
    expectRejected('symlink');
  });

  it('rejects dot-prefixed paths such as .github and .git', () => {
    for (const hidden of ['.github/workflows/evil.json', '.git/config.json', '.nojekyll']) {
      writeArtifact({ ...GOOD, [hidden]: '{}' });
      expectRejected('dot-prefixed');
    }
  });

  it('rejects path segments with unusual characters', () => {
    writeArtifact({ ...GOOD, 'a b.md': 'x' });
    expectRejected('path not allowed');
  });

  it('rejects an artifact larger than 20 MB', () => {
    writeArtifact(GOOD);
    fs.writeFileSync(path.join(artifact, 'CHANGELOG.md'), Buffer.alloc(21 * 1024 * 1024, 32));
    expectRejected('larger than 20 MB');
  });

  it('rejects an artifact without README.md', () => {
    writeArtifact({ LICENSE: 'MIT' });
    expectRejected('no README.md');
  });
});

describe('assemble-release PNG check (same rules as src/png.ts)', () => {
  function withPng(png: Buffer): void {
    writeArtifact({ ...GOOD, 'workflows/a-b/screenshot.png': png });
  }

  function expectRejected(message: string): void {
    const { code, out } = runScript('2.0.0');
    expect(code).toBe(1);
    expect(out).toContain(message);
    expect(fs.existsSync(bundle)).toBe(false);
  }

  it.each(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP', 'tIME'])('rejects the %s chunk', (type) => {
    const extra = metadataChunks().filter((c) => c.toString('latin1', 4, 8) === type);
    withPng(makePng({ width: 20, height: 10, extra }));
    expectRejected(`PNG chunk not allowed (${type})`);
  });

  it('accepts every allowed ancillary chunk', () => {
    const extra = ['gAMA', 'cHRM', 'sRGB', 'pHYs'].map((type) => chunk(type));
    withPng(makePng({ width: 20, height: 10, extra }));
    expect(runScript().code).toBe(0);
  });

  it('rejects a bad signature, bad checksum, data after IEND and missing IEND', () => {
    withPng(Buffer.from('not a png'));
    expectRejected('not a PNG');
    const good = makePng({ width: 20, height: 10 });
    const broken = Buffer.from(good);
    broken.writeUInt8(broken.readUInt8(broken.length - 20) ^ 0xff, broken.length - 20);
    withPng(broken);
    expectRejected('bad checksum');
    withPng(Buffer.concat([good, Buffer.from('x')]));
    expectRejected('data after IEND');
    withPng(Buffer.concat([good, chunk('IEND')]));
    expectRejected('data after IEND');
    withPng(Buffer.concat([PNG_SIGNATURE, ihdr(20, 10)]));
    expectRejected('no IEND');
    withPng(good.subarray(0, good.length - 5));
    expectRejected('truncated');
    withPng(Buffer.concat([PNG_SIGNATURE, chunk('IDAT'), chunk('IEND')]));
    expectRejected('start with IHDR');
  });

  it('keeps the chunk allowlist identical to src/png.ts', async () => {
    const script = (await import(pathToFileURL(scriptPath).href)) as {
      ALLOWED_PNG_CHUNKS: string[];
    };
    expect([...script.ALLOWED_PNG_CHUNKS].sort()).toEqual([...ALLOWED_PNG_CHUNKS].sort());
  });
});

describe('assemble-release trust boundary (N-T7)', () => {
  it('is a single file that imports only node: built-ins', () => {
    const source = fs.readFileSync(scriptPath, 'utf8');
    const specifiers = [
      ...source.matchAll(/(?:^|\n)\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/g),
      ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
      ...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((match) => match[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier).toMatch(/^node:/);
    }
    expect(source).not.toMatch(/^\s*import\s+['"]/m);
  });

  it('never pushes or tags (the push job does that)', () => {
    const source = fs.readFileSync(scriptPath, 'utf8');
    expect(source).not.toMatch(/'push'|refs\/tags/);
  });

  it('lives in a folder that CODEOWNERS assigns to the owner', () => {
    const owners = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', '..', '.github', 'CODEOWNERS'),
      'utf8',
    );
    expect(owners).toMatch(/^\/apps\/n8n-portfolio\/publish\/\s+@VaerLebox$/m);
  });
});
