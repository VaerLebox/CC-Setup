import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RESPONSE_BYTES, configFilePath, fetchWorkflowRaw, loadConfig } from './n8n-api.js';
import { RAW_MAX_AGE_MS, pruneRawFiles, pullWorkflow, runPull } from './pull.js';

// Synthetischer Schlüssel, nur für Tests.
const API_KEY = ['fake', 'key', 'for', 'tests', '0123456789'].join('-');
const URL_OK = 'http://127.0.0.1:5678';
const RAW = fs.readFileSync(new URL('../fixtures/raw-export.json', import.meta.url), 'utf8');

// Die Rechteprüfung (0600) und die Ordnerrechte sind POSIX-spezifisch: Windows kennt keine
// POSIX-Modi, der Befehl läuft dort nicht (siehe Test "refuses to run on Windows").
const SKIP_ON_WINDOWS = process.platform === 'win32';

let home: string;
let root: string;

function writeConfig(content: string, mode = 0o600): void {
  const file = configFilePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode });
  fs.chmodSync(file, mode);
}

function writeValidConfig(): void {
  writeConfig(`# comment\nN8N_URL=${URL_OK}\nN8N_API_KEY=${API_KEY}\n`);
}

function respond(body: string, init: ResponseInit = {}): typeof fetch {
  return vi.fn(() => Promise.resolve(new Response(body, init)));
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-home-'));
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-root-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(SKIP_ON_WINDOWS)('loadConfig', () => {
  it('reads URL and key from the env file', () => {
    writeValidConfig();
    expect(loadConfig(home)).toEqual({ url: URL_OK, apiKey: API_KEY });
  });

  it('refuses a missing file', () => {
    expect(() => loadConfig(home)).toThrow(/missing or unreadable/);
  });

  it('refuses a directory instead of a file', () => {
    fs.mkdirSync(configFilePath(home), { recursive: true });
    expect(() => loadConfig(home)).toThrow(/not a regular file/);
  });

  it.each([0o640, 0o604, 0o644, 0o660])('refuses file mode %o broader than 0600', (mode) => {
    writeConfig(`N8N_URL=${URL_OK}\nN8N_API_KEY=${API_KEY}\n`, mode);
    expect(() => loadConfig(home)).toThrow(/chmod 600/);
  });

  it.each([
    'http://localhost:5678',
    'http://192.168.1.5:5678',
    'https://127.0.0.1:5678',
    'http://127.0.0.1',
    'http://127.0.0.1:5678/',
    'http://127.0.0.1:5678/api',
    'http://127.0.0.1:0',
    'http://127.0.0.1:99999',
    'http://127.0.0.1:5678@evil.example',
    '',
  ])('refuses N8N_URL %j', (url) => {
    writeConfig(`N8N_URL=${url}\nN8N_API_KEY=${API_KEY}\n`);
    expect(() => loadConfig(home)).toThrow(/N8N_URL must be/);
  });

  it('refuses a missing or malformed key without echoing it', () => {
    writeConfig(`N8N_URL=${URL_OK}\n`);
    expect(() => loadConfig(home)).toThrow(/N8N_API_KEY/);
    writeConfig(`N8N_URL=${URL_OK}\nN8N_API_KEY=has space\n`);
    expect(() => loadConfig(home)).toThrow(/malformed/);
  });
});

describe('fetchWorkflowRaw', () => {
  const config = { url: URL_OK, apiKey: API_KEY };

  it('sends the key header, no redirects, to the validated URL', async () => {
    const fetchImpl = respond('{"a":1}');
    await expect(fetchWorkflowRaw(config, 'abc123', fetchImpl)).resolves.toBe('{"a":1}');
    const [url, init] = vi.mocked(fetchImpl).mock.calls[0] ?? [];
    expect(url).toBe(`${URL_OK}/api/v1/workflows/abc123`);
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect((init?.headers as Record<string, string>)['X-N8N-API-KEY']).toBe(API_KEY);
  });

  it.each(['', '../x', 'a/b', 'a b', 'x'.repeat(65), 'id?x=1'])(
    'rejects workflow id %j before any request',
    async (id) => {
      const fetchImpl = respond('{}');
      await expect(fetchWorkflowRaw(config, id, fetchImpl)).rejects.toThrow(/Invalid workflow id/);
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('reports HTTP errors by status only, without the body', async () => {
    const fetchImpl = respond(`secret body ${API_KEY}`, { status: 401 });
    const error = await fetchWorkflowRaw(config, 'abc', fetchImpl).catch((e: unknown) => e);
    expect(String(error)).toContain('401');
    expect(String(error)).not.toContain('secret body');
    expect(String(error)).not.toContain(API_KEY);
  });

  it('aborts on a redirect without a second request', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError(`redirect to ${API_KEY}`)));
    const error = await fetchWorkflowRaw(config, 'abc', fetchImpl).catch((e: unknown) => e);
    expect(String(error)).toMatch(/request failed/);
    expect(String(error)).not.toContain(API_KEY);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects an oversized declared Content-Length', async () => {
    const fetchImpl = respond('{}', {
      headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) },
    });
    await expect(fetchWorkflowRaw(config, 'abc', fetchImpl)).rejects.toThrow(/too large/);
  });

  it('rejects an oversized streamed body without Content-Length', async () => {
    const fetchImpl = respond('x'.repeat(MAX_RESPONSE_BYTES + 1));
    await expect(fetchWorkflowRaw(config, 'abc', fetchImpl)).rejects.toThrow(/too large/);
  });

  it('handles an empty body and a failing stream generically', async () => {
    const empty = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    await expect(fetchWorkflowRaw(config, 'abc', empty)).resolves.toBe('');
    const broken = new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(new Error(`boom ${API_KEY}`));
        },
      }),
    );
    const error = await fetchWorkflowRaw(config, 'abc', () => Promise.resolve(broken)).catch(
      (e: unknown) => e,
    );
    expect(String(error)).toMatch(/could not be read/);
    expect(String(error)).not.toContain(API_KEY);
  });
});

describe.skipIf(SKIP_ON_WINDOWS)('pullWorkflow', () => {
  const now = () => new Date('2030-01-15T10:20:30.456Z');

  it('writes sanitized workflow and meta stub, raw file outside the repo', async () => {
    writeValidConfig();
    const result = await pullWorkflow('abc123', 'demo-flow', {
      packageRoot: root,
      home,
      fetchImpl: respond(RAW),
      now,
    });
    expect(result.written).toBe(true);
    const folder = path.join(root, 'workflows', 'demo-flow');
    const workflow = fs.readFileSync(path.join(folder, 'workflow.json'), 'utf8');
    expect(workflow).not.toContain('FAKE-PINNED-CUSTOMER');
    expect(workflow).not.toContain('FAKEWORKFLOWID01');
    const meta = JSON.parse(fs.readFileSync(path.join(folder, 'meta.json'), 'utf8')) as {
      slug: string;
      requiredCredentials: string[];
    };
    expect(meta.slug).toBe('demo-flow');
    expect(meta.requiredCredentials.length).toBeGreaterThan(0);
    expect(fs.readdirSync(folder).sort()).toEqual(['meta.json', 'workflow.json']);

    expect(result.rawFile).toBe(
      path.join(home, '.local/share/cc-setup/n8n-raw/demo-flow-2030-01-15T10-20-30-456Z.json'),
    );
    expect(fs.readFileSync(result.rawFile, 'utf8')).toBe(RAW);
    expect(fs.statSync(result.rawFile).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(result.rawFile)).mode & 0o777).toBe(0o700);
    expect(fs.existsSync(path.join(root, 'n8n-raw'))).toBe(false);
  });

  it('keeps an existing meta.json and only updates requiredCredentials', async () => {
    writeValidConfig();
    const folder = path.join(root, 'workflows', 'demo-flow');
    fs.mkdirSync(folder, { recursive: true });
    const existing = {
      slug: 'demo-flow',
      title: 'Hand written title',
      summary: 'S',
      problem: 'P',
      solution: 'Sol',
      steps: ['one'],
      setup: [],
      requiredCredentials: ['stale'],
      origin: 'thesis',
      allowedValues: [],
    };
    fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify(existing));
    await pullWorkflow('abc', 'demo-flow', {
      packageRoot: root,
      home,
      fetchImpl: respond(RAW),
      now,
    });
    const meta = JSON.parse(fs.readFileSync(path.join(folder, 'meta.json'), 'utf8')) as {
      title: string;
      origin: string;
      requiredCredentials: string[];
    };
    expect(meta.title).toBe('Hand written title');
    expect(meta.origin).toBe('thesis');
    expect(meta.requiredCredentials).not.toContain('stale');
  });

  it('fails on an unreadable existing meta.json', async () => {
    writeValidConfig();
    const folder = path.join(root, 'workflows', 'demo-flow');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'meta.json'), '{nope');
    await expect(
      pullWorkflow('abc', 'demo-flow', { packageRoot: root, home, fetchImpl: respond(RAW), now }),
    ).rejects.toThrow(/meta.json is not valid JSON/);
  });

  it('writes nothing to the repo when findings exist', async () => {
    writeValidConfig();
    const dirty = JSON.stringify({
      name: 'Dirty',
      nodes: [
        {
          id: 'n1',
          name: 'Code',
          type: 'n8n-nodes-base.code',
          typeVersion: 2,
          position: [0, 0],
          parameters: {
            jsCode: `const t = "${['gh', 'p_', 'FAKEFAKEFAKEFAKEFAKE0123456789ab'].join('')}";`,
          },
        },
      ],
      connections: {},
    });
    const result = await pullWorkflow('abc', 'dirty', {
      packageRoot: root,
      home,
      fetchImpl: respond(dirty),
      now,
    });
    expect(result.written).toBe(false);
    expect(result.findings.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(root, 'workflows'))).toBe(false);
    expect(fs.existsSync(result.rawFile)).toBe(true);
  });

  it('rejects invalid slugs before reading config or sending a request', async () => {
    const fetchImpl = respond(RAW);
    for (const slug of ['../evil', 'Bad_Slug', '', 'a'.repeat(61)]) {
      await expect(
        pullWorkflow('abc', slug, { packageRoot: root, home, fetchImpl }),
      ).rejects.toThrow(/Invalid workflow slug/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects an HTTP error and invalid JSON', async () => {
    writeValidConfig();
    await expect(
      pullWorkflow('abc', 'demo', {
        packageRoot: root,
        home,
        fetchImpl: respond('', { status: 500 }),
      }),
    ).rejects.toThrow(/500/);
    await expect(
      pullWorkflow('abc', 'demo', { packageRoot: root, home, fetchImpl: respond('<html>') }),
    ).rejects.toThrow(/not valid JSON/);
    expect(fs.existsSync(path.join(root, 'workflows'))).toBe(false);
  });
});

describe('pruneRawFiles', () => {
  it('deletes raw json files older than 30 days and keeps newer ones', () => {
    const dir = path.join(home, 'raw');
    fs.mkdirSync(dir);
    const current = new Date('2030-03-01T00:00:00Z');
    const old = path.join(dir, 'old.json');
    const fresh = path.join(dir, 'fresh.json');
    const other = path.join(dir, 'old.txt');
    for (const file of [old, fresh, other]) {
      fs.writeFileSync(file, '{}');
    }
    const oldTime = new Date(current.getTime() - RAW_MAX_AGE_MS - 1000);
    fs.utimesSync(old, oldTime, oldTime);
    fs.utimesSync(other, oldTime, oldTime);
    fs.utimesSync(fresh, new Date(current.getTime() - 1000), new Date(current.getTime() - 1000));
    pruneRawFiles(dir, current);
    expect(fs.readdirSync(dir).sort()).toEqual(['fresh.json', 'old.txt']);
  });
});

describe('pruneRawFiles – concurrent deletion', () => {
  const setup = () => {
    const dir = path.join(home, 'raw');
    fs.mkdirSync(dir);
    const current = new Date('2030-03-01T00:00:00Z');
    const old = path.join(dir, 'old.json');
    fs.writeFileSync(old, '{}');
    const oldTime = new Date(current.getTime() - RAW_MAX_AGE_MS - 1000);
    fs.utimesSync(old, oldTime, oldTime);
    return { dir, current };
  };
  const errno = (code: string) => Object.assign(new Error(code), { code });

  it('ignores a file that vanishes before it is deleted', () => {
    const { dir, current } = setup();
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
      throw errno('ENOENT');
    });
    expect(() => {
      pruneRawFiles(dir, current);
    }).not.toThrow();
  });

  it('reports other errors', () => {
    const { dir, current } = setup();
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
      throw errno('EACCES');
    });
    expect(() => {
      pruneRawFiles(dir, current);
    }).toThrow('EACCES');
  });
});

describe.skipIf(SKIP_ON_WINDOWS)('runPull', () => {
  const run = async (args: string[], fetchImpl: typeof fetch) => {
    const lines: string[] = [];
    const code = await runPull(args, { packageRoot: root, home, fetchImpl }, (l) => lines.push(l));
    return { code, lines };
  };

  it('prints usage for wrong arguments', async () => {
    expect((await run(['only-one'], respond(RAW))).code).toBe(2);
  });

  it('returns 0 on success', async () => {
    writeValidConfig();
    const { code, lines } = await run(['abc', 'demo-flow'], respond(RAW));
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('pull: OK');
  });

  it('returns 1 with masked findings and no key in the output', async () => {
    writeValidConfig();
    const secret = ['gh', 'p_', 'FAKEFAKEFAKEFAKEFAKE0123456789ab'].join('');
    const dirty = JSON.stringify({
      name: 'Dirty',
      nodes: [
        {
          id: 'n1',
          name: 'Code',
          type: 'n8n-nodes-base.code',
          typeVersion: 2,
          position: [0, 0],
          parameters: { jsCode: secret },
        },
      ],
      connections: {},
    });
    const { code, lines } = await run(['abc', 'dirty'], respond(dirty));
    const output = lines.join('\n');
    expect(code).toBe(1);
    expect(output).toContain('FINDING');
    expect(output).not.toContain(secret);
  });

  it('returns 1 with a safe message on errors and never prints the key', async () => {
    writeValidConfig();
    const { code, lines } = await run(['abc', 'demo'], respond('nope', { status: 403 }));
    expect(code).toBe(1);
    expect(lines.join('\n')).toContain('403');
    expect(lines.join('\n')).not.toContain(API_KEY);
  });

  it('hides unexpected error details', async () => {
    writeValidConfig();
    const fetchImpl = respond(RAW);
    const bad = vi.spyOn(fs, 'mkdirSync').mockImplementation(() => {
      throw new Error(`disk ${API_KEY}`);
    });
    const { code, lines } = await run(['abc', 'demo'], fetchImpl);
    bad.mockRestore();
    expect(code).toBe(1);
    expect(lines.join('\n')).toBe('pull: FAILED unexpected error.');
  });
});

describe('runPull on Windows', () => {
  it('refuses to run on Windows and asks for WSL, before reading anything', async () => {
    const fetchImpl = respond(RAW);
    const lines: string[] = [];
    const code = await runPull(
      ['abc', 'demo'],
      { packageRoot: root, home, fetchImpl, platform: 'win32' },
      (l) => lines.push(l),
    );
    expect(code).toBe(1);
    expect(lines.join('\n')).toMatch(/WSL/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
