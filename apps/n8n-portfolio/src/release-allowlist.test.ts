import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chunk, makePng, metadataChunks } from './png.test-helper.js';
import { checkShowcaseFiles } from './showcase.js';

// Release allowlist with sub-workflow files (issue #122, ADR 0006 section 5).
// U8: the pattern in assemble-release.mjs equals the one in the workflow template.
// The third copy (src/showcase.ts) is compared through the same path table, not through .source:
// WORKFLOW_FILE there is not exported and stricter (sub--x.json is rejected there, not by SHOWCASE_PATH).
const scriptPath = path.resolve(import.meta.dirname, '..', 'publish', 'assemble-release.mjs');
const templatePath = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '.github',
  'showcase',
  'publish-portfolio.yml',
);

let tmp: string;
let clone: string;
let artifact: string;
let bundle: string;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function runScript() {
  const result = spawnSync(
    'node',
    [scriptPath, '--artifact', artifact, '--repo', clone, '--version', '1.0.0', '--bundle', bundle],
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

const png = makePng({ width: 20, height: 10 });
const BASE = {
  'README.md': '# showcase',
  'workflows/a-b/workflow.json': '{}',
  'workflows/a-b/README.md': '# a',
  'workflows/a-b/screenshot.png': png,
  'workflows/a-b/sub-x.json': '{}',
  'workflows/a-b/screenshot-sub-x.png': png,
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'allowlist-test-'));
  clone = path.join(tmp, 'clone');
  artifact = path.join(tmp, 'artifact');
  bundle = path.join(tmp, 'out', 'release.bundle');
  const remote = path.join(tmp, 'remote.git');
  git(tmp, 'init', '-q', '--bare', '-b', 'main', remote);
  git(tmp, 'clone', '-q', remote, clone);
}, 30_000);

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('release allowlist with sub-workflow files', () => {
  it('U8: SHOWCASE_PATH equals the path_pattern of the workflow template', async () => {
    const script = (await import(pathToFileURL(scriptPath).href)) as { SHOWCASE_PATH: RegExp };
    const match = /^\s*path_pattern='(.+)'$/m.exec(fs.readFileSync(templatePath, 'utf8'));
    expect(match).not.toBeNull();
    expect(script.SHOWCASE_PATH.source).toBe(new RegExp(match?.[1] ?? '').source);
  });

  it.each([
    ['workflows/a-b/sub-.json', false],
    ['workflows/a-b/sub-a/b.json', false],
    ['workflows/a-b/Sub-x.json', false],
    ['workflows/a-b/screenshot-sub-x.PNG', false],
    ['workflows/a-b/sub-x.json.png', false],
    ['workflows/a-b/.sub-x.json', false],
    ['workflows/../sub-x.json', false],
    ['workflows/a-b/sub-x.json\nworkflows/a-b/workflow.json', false],
    ['workflows/a-b/sub-x.json', true],
    ['workflows/a-b/screenshot-sub-x.png', true],
  ])('path table: %j accepted=%s by SHOWCASE_PATH and template path_pattern', async (name, ok) => {
    const script = (await import(pathToFileURL(scriptPath).href)) as { SHOWCASE_PATH: RegExp };
    const match = /^\s*path_pattern='(.+)'$/m.exec(fs.readFileSync(templatePath, 'utf8'));
    expect(match).not.toBeNull();
    const template = new RegExp(match?.[1] ?? '');
    expect(script.SHOWCASE_PATH.test(name)).toBe(ok);
    expect(template.test(name)).toBe(ok);
    const meta = {
      slug: 'a-b',
      requiredCredentials: [],
      origin: 'new' as const,
      allowedValues: [],
      subWorkflows: [{ name: 'x', requiredCredentials: [] }],
    };
    const rejected = checkShowcaseFiles(
      new Map([[name, Buffer.from('{}')]]),
      undefined,
      new Map([['a-b', meta]]),
      [],
    ).some((item) => item.kind === 'unexpected-file');
    expect(rejected).toBe(!ok);
  });

  it('accepts sub-x.json and screenshot-sub-x.png', () => {
    writeArtifact(BASE);
    const { code, out } = runScript();
    expect(out).toContain('bundled');
    expect(code).toBe(0);
    expect(fs.existsSync(bundle)).toBe(true);
  });

  it('U10: rejects a tEXt chunk in screenshot-sub-x.png, no bundle', () => {
    const extra = metadataChunks().filter((c) => c.toString('latin1', 4, 8) === 'tEXt');
    writeArtifact({
      ...BASE,
      'workflows/a-b/screenshot-sub-x.png': makePng({ width: 20, height: 10, extra }),
    });
    const { code, out } = runScript();
    expect(code).toBe(1);
    expect(out).toContain('PNG chunk not allowed (tEXt): workflows/a-b/screenshot-sub-x.png');
    expect(fs.existsSync(bundle)).toBe(false);
  });

  it('rejects names outside the sub-workflow pattern', () => {
    for (const bad of [
      // Upper-case name must differ from BASE's sub-x.json beyond case, or Windows overwrites it.
      'workflows/a-b/sub-Y.json',
      'workflows/a-b/sub-.png',
      'workflows/a-b/sub-x.png',
    ]) {
      writeArtifact({ ...BASE, [bad]: chunk('IEND') });
      const { code, out } = runScript();
      expect(code).toBe(1);
      expect(out).toContain('showcase file set');
      expect(fs.existsSync(bundle)).toBe(false);
    }
  });

  it('aborts without a bundle when sub-workflow files push the total over 20 MB', () => {
    writeArtifact({ ...BASE, 'workflows/a-b/sub-x.json': Buffer.alloc(21 * 1024 * 1024, 32) });
    const { code, out } = runScript();
    expect(code).toBe(1);
    expect(out).toContain('larger than 20 MB');
    expect(fs.existsSync(bundle)).toBe(false);
  });
});
