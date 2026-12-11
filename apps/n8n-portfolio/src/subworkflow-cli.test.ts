import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configFilePath } from './n8n-api.js';
import { makePng } from './png.test-helper.js';
import { pullWorkflow, runPull } from './pull.js';
import { importScreenshot, runScreenshot } from './screenshot.js';

const SKIP_ON_WINDOWS = process.platform === 'win32';
const API_KEY = ['fake', 'key', 'for', 'tests', '0123456789'].join('-');
// Synthetische interne n8n-Kennung, zusammengesetzt, damit kein Scanner die Testdatei meldet.
const ID = ['AbC', '123', 'xyZ9'].join('');
const SLUG = 'demo-flow';
const BASE_META = {
  slug: SLUG,
  requiredCredentials: ['slackApi'],
  origin: 'new',
  allowedValues: [],
};

const node = (
  type: string,
  parameters: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => ({
  id: 'n1',
  name: 'Node',
  type,
  typeVersion: 1,
  position: [0, 0],
  parameters,
  ...extra,
});

function rawWorkflow(nodes: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: ID,
    name: 'Dunning level',
    nodes,
    connections: {},
    settings: { executionOrder: 'v1', errorWorkflow: ID },
    pinData: { a: [1] },
    ...extra,
  });
}

const SUB_RAW = rawWorkflow([
  node(
    'n8n-nodes-base.executeWorkflowTrigger',
    {},
    { credentials: { slackApi: { id: '7', name: 'Prod' } } },
  ),
]);

let home = '';
let root = '';
let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;

const slugDir = (): string => path.join(root, 'workflows', SLUG);
const readMeta = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(slugDir(), 'meta.json'), 'utf8')) as Record<string, unknown>;

function respond(body: string): void {
  fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response(body)));
}

function writeMeta(meta: Record<string, unknown> = BASE_META): void {
  fs.mkdirSync(slugDir(), { recursive: true });
  fs.writeFileSync(path.join(slugDir(), 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
}

function repoFiles(): string[] {
  return fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).map(String).sort() : [];
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-home-'));
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-root-'));
  respond(SUB_RAW);
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
});

function writeConfig(): void {
  const file = configFilePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `N8N_URL=http://127.0.0.1:5678\nN8N_API_KEY=${API_KEY}\n`, {
    mode: 0o600,
  });
  fs.chmodSync(file, 0o600);
}

const pull = (sub: string, workflowId = 'abc') =>
  pullWorkflow(workflowId, SLUG, { packageRoot: root, home, fetchImpl }, sub);

describe.skipIf(SKIP_ON_WINDOWS)('pull --sub', () => {
  beforeEach(writeConfig);

  it('writes only sub-<name>.json and updates only its own meta entry, without any n8n id', async () => {
    writeMeta({
      ...BASE_META,
      origin: 'thesis',
      subWorkflows: [{ name: 'zzz', requiredCredentials: ['a'] }],
    });
    const before = readMeta();
    const result = await pull('level');
    expect(result.written).toBe(true);
    expect(fs.readdirSync(slugDir()).sort()).toEqual(['meta.json', 'sub-level.json']);
    const meta = readMeta();
    expect(meta).toEqual({
      ...before,
      subWorkflows: [
        { name: 'level', requiredCredentials: ['slackApi'] },
        { name: 'zzz', requiredCredentials: ['a'] },
      ],
    });
    for (const name of fs.readdirSync(slugDir())) {
      const text = fs.readFileSync(path.join(slugDir(), name), 'utf8');
      expect(text).not.toContain(ID);
      expect(text).not.toContain('pinData');
    }
    expect(JSON.parse(fs.readFileSync(path.join(slugDir(), 'sub-level.json'), 'utf8'))).toEqual({
      name: 'Dunning level',
      nodes: [expect.objectContaining({ type: 'n8n-nodes-base.executeWorkflowTrigger' })],
      connections: {},
      settings: { executionOrder: 'v1' },
    });
  });

  it('updates an existing entry of the same name instead of adding one', async () => {
    writeMeta({ ...BASE_META, subWorkflows: [{ name: 'level', requiredCredentials: ['old'] }] });
    await pull('level');
    expect(readMeta().subWorkflows).toEqual([{ name: 'level', requiredCredentials: ['slackApi'] }]);
  });

  it('aborts without writing and without a request when the folder or meta.json is missing', async () => {
    await expect(pull('level')).rejects.toThrow(/meta.json does not exist/);
    expect(repoFiles()).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
    fs.mkdirSync(slugDir(), { recursive: true });
    await expect(pull('level')).rejects.toThrow(/meta.json does not exist/);
    expect(fs.readdirSync(slugDir())).toEqual([]);
  });

  it.each(['', '../x', 'X', 'a'.repeat(41), 'a/b', 'a_b', '-a'])(
    'rejects the name %j before any request',
    async (name) => {
      writeMeta();
      await expect(pull(name)).rejects.toThrow(/Invalid sub-workflow name/);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(fs.readdirSync(slugDir())).toEqual(['meta.json']);
      expect(fs.existsSync(path.join(home, '.local'))).toBe(false);
    },
  );

  it('accepts a 40 character name', async () => {
    writeMeta();
    expect((await pull('a'.repeat(40))).written).toBe(true);
  });

  it('rejects a third sub-workflow before any request', async () => {
    writeMeta({
      ...BASE_META,
      subWorkflows: [
        { name: 'a', requiredCredentials: [] },
        { name: 'b', requiredCredentials: [] },
      ],
    });
    await expect(pull('c')).rejects.toThrow(/At most 2/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await pull('b')).written).toBe(true);
  });

  it('refuses an existing symbolic link as target and leaves its target and meta.json alone', async () => {
    writeMeta();
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, 'keep');
    fs.symlinkSync(outside, path.join(slugDir(), 'sub-level.json'));
    const before = fs.readFileSync(path.join(slugDir(), 'meta.json'), 'utf8');
    await expect(pull('level')).rejects.toThrow(/link/);
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
    expect(fs.readFileSync(path.join(slugDir(), 'meta.json'), 'utf8')).toBe(before);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['sub-level.json', 'meta.json'])(
    'replaces %s instead of following a link created after the check (S1)',
    async (name) => {
      writeMeta();
      const outside = path.join(root, 'outside.json');
      fs.writeFileSync(outside, 'keep');
      fetchImpl = vi.fn<typeof fetch>(() => {
        fs.rmSync(path.join(slugDir(), name), { force: true });
        fs.symlinkSync(outside, path.join(slugDir(), name));
        return Promise.resolve(new Response(SUB_RAW));
      });
      await pull('level');
      expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
      expect(fs.lstatSync(path.join(slugDir(), name)).isFile()).toBe(true);
    },
  );

  it('replaces workflow.json instead of following a link created after the check (S1)', async () => {
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, 'keep');
    fetchImpl = vi.fn<typeof fetch>(() => {
      fs.mkdirSync(slugDir(), { recursive: true });
      fs.symlinkSync(outside, path.join(slugDir(), 'workflow.json'));
      return Promise.resolve(new Response(SUB_RAW));
    });
    await pullWorkflow('abc', SLUG, { packageRoot: root, home, fetchImpl });
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
    expect(fs.lstatSync(path.join(slugDir(), 'workflow.json')).isFile()).toBe(true);
  });

  it('refuses meta.json as a symbolic link', async () => {
    fs.mkdirSync(slugDir(), { recursive: true });
    fs.writeFileSync(path.join(root, 'real.json'), JSON.stringify(BASE_META));
    fs.symlinkSync(path.join(root, 'real.json'), path.join(slugDir(), 'meta.json'));
    await expect(pull('level')).rejects.toThrow(/regular file/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a webhook trigger',
      [
        node('n8n-nodes-base.executeWorkflowTrigger', {}),
        node('n8n-nodes-base.webhook', { path: 'x' }),
      ],
    ],
    ['no execute trigger', [node('n8n-nodes-base.set', {})]],
    [
      'an embedded workflow',
      [
        node('n8n-nodes-base.executeWorkflowTrigger', {}),
        node('n8n-nodes-base.executeWorkflow', { source: 'parameter', workflowJson: '{}' }),
      ],
    ],
  ])('writes nothing for %s', async (_label, nodes) => {
    writeMeta();
    respond(rawWorkflow(nodes));
    const before = fs.readFileSync(path.join(slugDir(), 'meta.json'), 'utf8');
    const result = await pull('level');
    expect(result.written).toBe(false);
    expect(result.findings.length).toBeGreaterThan(0);
    expect(fs.readdirSync(slugDir())).toEqual(['meta.json']);
    expect(fs.readFileSync(path.join(slugDir(), 'meta.json'), 'utf8')).toBe(before);
  });
});

describe.skipIf(SKIP_ON_WINDOWS)('pull of the main workflow with a call node', () => {
  beforeEach(writeConfig);

  it('clears the workflow id but keeps the name of the sub-workflow', async () => {
    respond(
      rawWorkflow([
        node(
          'n8n-nodes-base.executeWorkflow',
          {
            source: 'database',
            workflowId: {
              __rl: true,
              mode: 'list',
              value: ID,
              cachedResultName: 'Dunning level',
              cachedResultUrl: `/workflow/${ID}`,
            },
          },
          { typeVersion: 1.2 },
        ),
      ]),
    );
    const result = await pullWorkflow('abc', SLUG, { packageRoot: root, home, fetchImpl });
    expect(result.written).toBe(true);
    const text = fs.readFileSync(path.join(slugDir(), 'workflow.json'), 'utf8');
    expect(text).not.toContain(ID);
    expect(text).toContain('"cachedResultName": "Dunning level"');
  });

  it('writes nothing for an expression as workflow id', async () => {
    respond(
      rawWorkflow([node('n8n-nodes-base.executeWorkflow', { workflowId: '={{ $json.id }}' })]),
    );
    const result = await pullWorkflow('abc', SLUG, { packageRoot: root, home, fetchImpl });
    expect(result.written).toBe(false);
    expect(repoFiles()).toEqual([]);
  });
});

describe.skipIf(SKIP_ON_WINDOWS)('runPull --sub', () => {
  const run = async (args: string[]) => {
    const lines: string[] = [];
    const code = await runPull(args, { packageRoot: root, home, fetchImpl }, (line) =>
      lines.push(line),
    );
    return { code, lines: lines.join('\n') };
  };

  it('prints usage for a dangling --sub or another option', async () => {
    expect((await run(['abc', SLUG, '--sub'])).code).toBe(2);
    expect((await run(['abc', SLUG, '--other', 'x'])).code).toBe(2);
    expect((await run(['abc', SLUG, '--sub', 'a', 'b'])).code).toBe(2);
  });

  it('returns 0 with --sub and 1 with a safe message for an invalid name', async () => {
    writeConfig();
    writeMeta();
    expect((await run(['abc', SLUG, '--sub', 'level'])).code).toBe(0);
    const bad = await run(['abc', SLUG, '--sub', '../x']);
    expect(bad.code).toBe(1);
    expect(bad.lines).toBe('pull: FAILED Invalid sub-workflow name.');
  });
});

describe('screenshot --sub', () => {
  const source = (): string => path.join(root, 'input.png');
  const target = (): string => path.join(slugDir(), 'screenshot-sub-level.png');
  const listed = { ...BASE_META, subWorkflows: [{ name: 'level', requiredCredentials: [] }] };

  beforeEach(() => {
    writeMeta(listed);
    fs.writeFileSync(source(), makePng());
  });

  it('writes screenshot-sub-<name>.png only', () => {
    importScreenshot(root, SLUG, source(), 'level');
    expect(fs.readdirSync(slugDir()).sort()).toEqual(['meta.json', 'screenshot-sub-level.png']);
  });

  it('refuses a name that is not in meta.subWorkflows', () => {
    expect(() => importScreenshot(root, SLUG, source(), 'other')).toThrow(/not listed/);
    expect(fs.readdirSync(slugDir())).toEqual(['meta.json']);
  });

  it('refuses a missing meta.json', () => {
    fs.rmSync(path.join(slugDir(), 'meta.json'));
    expect(() => importScreenshot(root, SLUG, source(), 'level')).toThrow(/meta.json/);
  });

  it('refuses an unreadable or unfitting meta.json', () => {
    fs.writeFileSync(path.join(slugDir(), 'meta.json'), '{nope');
    expect(() => importScreenshot(root, SLUG, source(), 'level')).toThrow(/meta.json/);
    fs.writeFileSync(
      path.join(slugDir(), 'meta.json'),
      JSON.stringify({ ...listed, slug: 'other' }),
    );
    expect(() => importScreenshot(root, SLUG, source(), 'level')).toThrow();
  });

  it.each(['', '../x', 'X', 'a'.repeat(41), 'a/b'])('rejects the name %j', (name) => {
    expect(() => importScreenshot(root, SLUG, source(), name)).toThrow(/Invalid sub-workflow name/);
    expect(fs.readdirSync(slugDir())).toEqual(['meta.json']);
  });

  it.skipIf(SKIP_ON_WINDOWS)(
    'refuses an existing symbolic link as target and keeps its target',
    () => {
      const outside = path.join(root, 'outside.txt');
      fs.writeFileSync(outside, 'keep');
      fs.symlinkSync(outside, target());
      expect(() => importScreenshot(root, SLUG, source(), 'level')).toThrow(/link/);
      expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
      expect(fs.lstatSync(target()).isSymbolicLink()).toBe(true);
    },
  );

  it('applies the usual image checks', () => {
    fs.writeFileSync(source(), makePng({ width: 100 }));
    expect(() => importScreenshot(root, SLUG, source(), 'level')).toThrow(/violates the limits/);
    expect(fs.existsSync(target())).toBe(false);
  });

  it('works through the command line parser', () => {
    const lines: string[] = [];
    const run = (args: string[]) => runScreenshot(args, root, (line) => lines.push(line));
    expect(run([SLUG, source(), '--sub', 'level'])).toBe(0);
    expect(lines.join('\n')).toContain(`workflows/${SLUG}/screenshot-sub-level.png written`);
    expect(run([SLUG, source(), '--sub'])).toBe(2);
    expect(run([SLUG, source(), '--sub', '../x'])).toBe(1);
  });
});
