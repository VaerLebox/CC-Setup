import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const scriptPath = path.resolve(import.meta.dirname, '..', 'publish', 'assemble-release.mjs');
const SOURCE_SHA = 'a'.repeat(40);

let tmp: string;
let remote: string;
let work: string;
let artifact: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function runScript(version = '1.0.0', sourceSha = SOURCE_SHA) {
  const result = spawnSync(
    'node',
    [
      scriptPath,
      '--artifact',
      artifact,
      '--repo',
      work,
      '--version',
      version,
      '--source-sha',
      sourceSha,
    ],
    { encoding: 'utf8' },
  );
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

function writeArtifact(files: Record<string, string>): void {
  fs.rmSync(artifact, { recursive: true, force: true });
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(artifact, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

const CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; ` +
  `style-src 'self'; base-uri 'none'; form-action 'none'">`;
const PAGE = `<!doctype html><head>${CSP_META}</head><body><p>hi</p></body>`;
const GOOD = { 'index.html': PAGE, 'style.css': 'p{}', 'workflows/a/workflow.json': '{}' };

// Building the fixture (bare init, clone, commit, push) costs many process starts, which is
// slow on Windows. It is done once per file and only copied for each test.
let template: string;

beforeAll(() => {
  template = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-template-'));
  const templateRemote = path.join(template, 'remote.git');
  const templateWork = path.join(template, 'work');
  git(template, 'init', '--bare', '-b', 'main', templateRemote);
  git(template, 'clone', templateRemote, templateWork);
  git(templateWork, 'config', 'user.name', 'setup');
  git(templateWork, 'config', 'user.email', 'setup@example.invalid');
  fs.mkdirSync(path.join(templateWork, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(
    path.join(templateWork, '.github', 'workflows', 'publish-portfolio.yml'),
    'name: x\n',
  );
  fs.writeFileSync(path.join(templateWork, 'old.html'), '<p>old</p>');
  git(templateWork, 'add', '--all');
  git(templateWork, 'commit', '-m', 'chore: setup');
  git(templateWork, 'push', 'origin', 'HEAD:main');
}, 60_000);

afterAll(() => {
  fs.rmSync(template, { recursive: true, force: true });
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-test-'));
  remote = path.join(tmp, 'remote.git');
  work = path.join(tmp, 'work');
  artifact = path.join(tmp, 'artifact');
  fs.cpSync(path.join(template, 'remote.git'), remote, { recursive: true });
  fs.cpSync(path.join(template, 'work'), work, { recursive: true });
  git(work, 'remote', 'set-url', 'origin', remote);
  writeArtifact(GOOD);
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('assemble-release script', () => {
  it('publishes the first release as exactly one commit on top of the setup commit', () => {
    const { code, out } = runScript('1.0.0');
    expect(out).toContain('release committed');
    expect(code).toBe(0);
    expect(git(remote, 'rev-list', '--count', 'main').trim()).toBe('2');
    expect(git(remote, 'log', '-1', '--format=%s%n%an%n%b', 'main')).toContain('release: v1.0.0');
    expect(git(remote, 'log', '-1', '--format=%an', 'main').trim()).toBe('github-actions[bot]');
    expect(git(remote, 'log', '-1', '--format=%b', 'main')).toContain(SOURCE_SHA);
    expect(git(remote, 'tag', '--list')).toContain('v1.0.0');
    const files = git(remote, 'ls-tree', '-r', '--name-only', 'main');
    expect(files).toContain('index.html');
    expect(files).toContain('workflows/a/workflow.json');
    expect(files).not.toContain('old.html');
  });

  it('keeps .github/ and adds exactly one more commit for the second release', () => {
    expect(runScript('1.0.0').code).toBe(0);
    expect(runScript('1.1.0').code).toBe(0);
    expect(git(remote, 'rev-list', '--count', 'main').trim()).toBe('3');
    expect(git(remote, 'ls-tree', '-r', '--name-only', 'main')).toContain(
      '.github/workflows/publish-portfolio.yml',
    );
  });

  it('aborts when the tag already exists and changes nothing', () => {
    expect(runScript('1.0.0').code).toBe(0);
    const before = git(remote, 'rev-parse', 'main');
    const { code, out } = runScript('1.0.0');
    expect(code).toBe(1);
    expect(out).toContain('already exists');
    expect(git(remote, 'rev-parse', 'main')).toBe(before);
  });

  it('aborts on a bad version or source SHA', () => {
    expect(runScript('1.0').out).toContain('not X.Y.Z');
    expect(runScript('1.0.0; rm -rf /').code).toBe(1);
    expect(runScript('1.0.0', 'zz').out).toContain('source SHA');
    expect(git(remote, 'rev-list', '--count', 'main').trim()).toBe('1');
  });

  it('aborts on missing arguments', () => {
    const result = spawnSync('node', [scriptPath, '--repo', work], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing --artifact');
  });
});

describe('assemble-release artifact checks (artifact is data only)', () => {
  function expectRejected(message: string): void {
    const { code, out } = runScript('2.0.0');
    expect(code).toBe(1);
    expect(out).toContain(message);
    expect(git(remote, 'rev-list', '--count', 'main').trim()).toBe('1');
    expect(fs.existsSync(path.join(work, 'old.html'))).toBe(true);
  }

  it('rejects a file type outside the allowlist', () => {
    writeArtifact({ ...GOOD, 'run.js': 'alert(1)' });
    expectRejected('file type not allowed');
  });

  it('rejects symlinks', () => {
    writeArtifact(GOOD);
    fs.symlinkSync('/etc/passwd', path.join(artifact, 'link.html'));
    expectRejected('symlink');
  });

  it('rejects anything under .github or .git', () => {
    writeArtifact({ ...GOOD, '.github/workflows/evil.json': '{}' });
    expectRejected('.git');
  });

  it('rejects anything under .git', () => {
    writeArtifact({ ...GOOD, '.git/config.json': '{}' });
    expectRejected('.git');
  });

  it('rejects path segments with unusual characters', () => {
    writeArtifact({ ...GOOD, 'a b.html': '<p>x</p>' });
    expectRejected('path not allowed');
  });

  it('rejects script elements in html and svg', () => {
    writeArtifact({ ...GOOD, 'x.svg': '<svg><SCRIPT>1</SCRIPT></svg>' });
    expectRejected('script element');
    writeArtifact({ ...GOOD, 'index.html': `${PAGE}<script src=x></script>` });
    expectRejected('script element');
  });

  it.each([
    ['<a onclick="x()">a</a>', 'event handler attribute'],
    ['<svg onload=x></svg>', 'event handler attribute'],
    ['<a href="javascript:x()">a</a>', 'javascript: URL'],
    ['<img src="data:image/png;base64,AA">', 'data: URL'],
    ['<p style="background:url(data:x)">a</p>', 'data: URL'],
    ['<svg><foreignObject></foreignObject></svg>', 'foreignObject'],
  ])('rejects forbidden markup %s', (snippet, label) => {
    writeArtifact({ ...GOOD, 'index.html': `${PAGE}${snippet}` });
    expectRejected(label);
    writeArtifact({ ...GOOD, 'x.svg': snippet });
    expectRejected(label);
  });

  it('rejects an html page without the Content-Security-Policy line', () => {
    writeArtifact({ ...GOOD, 'index.html': '<p>hi</p>' });
    expectRejected('Content-Security-Policy');
    writeArtifact({ ...GOOD, 'other.html': '<p>no csp</p>' });
    expectRejected('Content-Security-Policy');
  });

  it('shows the full git error output when the push is rejected', () => {
    fs.writeFileSync(
      path.join(remote, 'hooks', 'pre-receive'),
      '#!/bin/sh\necho "rejected-by-test-hook: first line"\necho "second line of reason"\nexit 1\n',
      { mode: 0o755 },
    );
    const { code, out } = runScript('2.0.0');
    expect(code).toBe(1);
    expect(out).toContain('rejected-by-test-hook');
    expect(out).toContain('second line of reason');
  });

  it('rejects an artifact larger than 20 MB', () => {
    writeArtifact(GOOD);
    fs.writeFileSync(path.join(artifact, 'big.json'), Buffer.alloc(21 * 1024 * 1024, 32));
    expectRejected('larger than 20 MB');
  });

  it('rejects an artifact without index.html', () => {
    writeArtifact({ 'style.css': 'p{}' });
    expectRejected('no index.html');
  });

  it('accepts LICENSE, .nojekyll and .md files', () => {
    writeArtifact({ ...GOOD, LICENSE: 'MIT', '.nojekyll': '', 'README.md': '# x' });
    expect(runScript('2.0.0').code).toBe(0);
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

  it('lives in a folder that CODEOWNERS assigns to the owner', () => {
    const owners = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', '..', '..', '.github', 'CODEOWNERS'),
      'utf8',
    );
    expect(owners).toMatch(/^\/apps\/n8n-portfolio\/publish\/\s+@VaerLebox$/m);
  });
});
