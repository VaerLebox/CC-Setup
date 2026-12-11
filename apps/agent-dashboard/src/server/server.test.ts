import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DASHBOARD_SNAPSHOT_VERSION, type DashboardSnapshot } from '@cc-setup/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startDashboard, type RunningDashboard } from './server.js';

const SNAPSHOT: DashboardSnapshot = {
  version: DASHBOARD_SNAPSHOT_VERSION,
  generatedAt: '2026-12-11T10:00:00.000Z',
  repo: 'owner/name',
  agents: [],
  unassigned: [],
  errors: [],
};

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  options: { path?: string; method?: string; headers?: Record<string, string | undefined> } = {},
): Promise<Reply> {
  const headers: Record<string, string> = { Host: `127.0.0.1:${String(port)}` };
  for (const [key, value] of Object.entries(options.headers ?? {})) {
    if (value !== undefined) headers[key] = value;
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: options.path ?? '/',
        method: options.method ?? 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

let tmp: string;
let staticDir: string;
let running: RunningDashboard;
let logs: string[];
let snapshotFn: () => Promise<DashboardSnapshot>;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-test-'));
  staticDir = path.join(tmp, 'ui');
  fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>hi</h1>');
  fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(staticDir, 'notes.txt'), 'not allowed type');
  fs.writeFileSync(path.join(tmp, 'secret.html'), 'secret');
  logs = [];
  snapshotFn = () => Promise.resolve(SNAPSHOT);
  running = await startDashboard({
    getSnapshot: () => snapshotFn(),
    staticDir,
    port: 0,
    log: (message) => {
      logs.push(message);
    },
  });
});

afterAll(async () => {
  await running.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

afterEach(() => {
  snapshotFn = () => Promise.resolve(SNAPSHOT);
});

describe('binding and logging', () => {
  it('(I-1) binds to 127.0.0.1 and logs only start and stop', async () => {
    const probe = await startDashboard({
      getSnapshot: () => Promise.resolve(SNAPSHOT),
      staticDir,
      port: 0,
      log: (m) => {
        logs.push(m);
      },
    });
    expect(logs[logs.length - 1]).toBe(
      `Dashboard listening on http://127.0.0.1:${String(probe.port)}`,
    );
    await probe.close();
    expect(logs[logs.length - 1]).toBe('Dashboard stopped');
    expect(logs.every((l) => l.startsWith('Dashboard '))).toBe(true);
  });

  it('(I-1) is not reachable via another interface address', async () => {
    const external = Object.values(os.networkInterfaces())
      .flat()
      .find((i) => i && i.family === 'IPv4' && !i.internal);
    if (!external) return;
    await expect(
      new Promise((resolve, reject) => {
        const socket = net.connect({ host: external.address, port: running.port }, () => {
          resolve('connected');
        });
        socket.on('error', reject);
      }),
    ).rejects.toThrow();
  });

  it('(S-3) fails with a clear message when the port is taken, without fallback', async () => {
    await expect(
      startDashboard({
        getSnapshot: () => Promise.resolve(SNAPSHOT),
        staticDir,
        port: running.port,
        log: () => {},
      }),
    ).rejects.toThrow(`Port ${String(running.port)} is already in use`);
  });
});

describe('Host check (S-1)', () => {
  it('serves the exact Host 127.0.0.1:<port>', async () => {
    expect((await request(running.port)).status).toBe(200);
  });

  it.each([
    ['localhost', (p: number) => `localhost:${String(p)}`],
    ['foreign host', (p: number) => `evil.example:${String(p)}`],
    ['nip.io rebinding', (p: number) => `127.0.0.1.nip.io:${String(p)}`],
    ['wrong port', (p: number) => `127.0.0.1:${String(p + 1)}`],
    ['no port', () => '127.0.0.1'],
  ])('rejects %s with 403', async (_name, host) => {
    const reply = await request(running.port, {
      headers: { Host: host(running.port) },
      path: '/api/snapshot',
    });
    expect(reply.status).toBe(403);
  });

  it('rejects a missing Host header with 403', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port: running.port }, () =>
        socket.write('GET / HTTP/1.0\r\n\r\n'),
      );
      let data = '';
      socket.on('data', (d) => (data += d.toString()));
      socket.on('end', () => {
        resolve(Number(/^HTTP\/1\.1 (\d+)/.exec(data)?.[1]));
      });
      socket.on('error', reject);
    });
    expect(status).toBe(403);
  });
});

describe('/api/snapshot', () => {
  it('returns the injected snapshot as JSON with no-store', async () => {
    const reply = await request(running.port, { path: '/api/snapshot' });
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body)).toEqual(SNAPSHOT);
    expect(reply.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it('(I-2) answers 500 without details when the snapshot function throws', async () => {
    snapshotFn = () => Promise.reject(new Error('secret ghp_abc at /home/marc/x'));
    const reply = await request(running.port, { path: '/api/snapshot' });
    expect(reply.status).toBe(500);
    expect(reply.body).not.toMatch(/ghp_|marc|Error|at /);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(logs.join('\n')).not.toMatch(/ghp_|marc/);
  });

  it.each(['cross-site', 'same-site'])('(S-2) rejects Sec-Fetch-Site %s with 403', async (site) => {
    const reply = await request(running.port, {
      path: '/api/snapshot',
      headers: { 'Sec-Fetch-Site': site },
    });
    expect(reply.status).toBe(403);
  });

  it.each(['same-origin', 'none'])('(S-2) allows Sec-Fetch-Site %s', async (site) => {
    const reply = await request(running.port, {
      path: '/api/snapshot',
      headers: { 'Sec-Fetch-Site': site },
    });
    expect(reply.status).toBe(200);
  });

  it('ignores the query string and answers 404 for unknown /api paths', async () => {
    expect((await request(running.port, { path: '/api/snapshot?x=1' })).status).toBe(200);
    expect((await request(running.port, { path: '/api/other' })).status).toBe(404);
  });
});

describe('headers', () => {
  it('(I-6) sets the full CSP and hardening headers on every response, no CORS', async () => {
    const csp =
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
      "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    const paths = ['/', '/api/snapshot', '/missing.js', '/api/other'];
    for (const p of paths) {
      const { headers } = await request(running.port, { path: p });
      expect(headers['content-security-policy']).toBe(csp);
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['referrer-policy']).toBe('no-referrer');
      expect(Object.keys(headers).some((h) => h.startsWith('access-control-'))).toBe(false);
    }
    const denied = await request(running.port, { method: 'POST' });
    expect(denied.headers['content-security-policy']).toBe(csp);
  });
});

describe('methods and URL limits', () => {
  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'])(
    '(E-1) answers %s with 405',
    async (method) => {
      const reply = await request(running.port, { method, path: '/api/snapshot' });
      expect(reply.status).toBe(405);
      expect(reply.headers['allow']).toBe('GET');
    },
  );

  it('(D-4) answers URLs longer than 2048 characters with 414', async () => {
    const reply = await request(running.port, { path: `/${'a'.repeat(2048)}` });
    expect(reply.status).toBe(414);
  });

  it('(D-4) configures header and request timeouts', () => {
    expect(running.server.headersTimeout).toBe(10_000);
    expect(running.server.requestTimeout).toBe(10_000);
  });

  it('(D-4) sends no-store on every /api response including errors', async () => {
    const cases = [
      { path: '/api' },
      { path: '/api/unknown' },
      { path: '/api/snapshot', method: 'POST' },
      { path: '/api/snapshot', headers: { 'Sec-Fetch-Site': 'cross-site' } },
      { path: `/api/${'a'.repeat(2048)}` },
    ];
    for (const c of cases) {
      const reply = await request(running.port, c);
      expect(reply.status).not.toBe(200);
      expect(reply.headers['cache-control']).toBe('no-store');
    }
  });
});

describe('static files (T-4)', () => {
  it('serves index.html for / with a fixed content type', async () => {
    const reply = await request(running.port, { path: '/' });
    expect(reply.status).toBe(200);
    expect(reply.body).toBe('<h1>hi</h1>');
    expect(reply.headers['content-type']).toBe('text/html; charset=utf-8');
  });

  it('serves nested files', async () => {
    const reply = await request(running.port, { path: '/assets/app.js' });
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('text/javascript; charset=utf-8');
  });

  it('answers 404 for unknown paths, directories and disallowed extensions', async () => {
    for (const p of ['/nope.js', '/assets', '/assets/', '/notes.txt']) {
      expect((await request(running.port, { path: p })).status).toBe(404);
    }
  });

  it.each([
    '/../secret.html',
    '/%2e%2e/secret.html',
    '/%2e%2e%2fsecret.html',
    '/assets/../../secret.html',
    '/%2e%2e%5csecret.html',
    '/..%5csecret.html',
  ])('does not leave the static folder: %s', async (p) => {
    const reply = await request(running.port, { path: p });
    expect([400, 404]).toContain(reply.status);
    expect(reply.body).not.toContain('secret');
  });

  it('rejects NUL, backslash and broken encodings with 400', async () => {
    for (const p of ['/index.html%00.png', '/a%5Cb.html', '/%E0%A4%A']) {
      expect((await request(running.port, { path: p })).status).toBe(400);
    }
  });

  it.each([
    '/index.html::$DATA',
    '/a.html:x.js',
    '/a*.html',
    '/a%3F.html',
    '/a%22b.html',
    '/a%3Cb.js',
  ])('rejects Windows-special characters with 400: %s', async (p) => {
    expect((await request(running.port, { path: p })).status).toBe(400);
  });

  it.each([
    '/con.html',
    '/assets/NUL.js',
    '/aux',
    '/com1.txt.js',
    '/LPT9.html',
    '/a./b.html',
    '/a%20/b.html',
    '/x.html.',
    '/x.html%20',
  ])('rejects reserved device names and trailing dot/space with 400: %s', async (p) => {
    expect((await request(running.port, { path: p })).status).toBe(400);
  });

  it('does not decode twice', async () => {
    fs.writeFileSync(path.join(staticDir, 'a%2eb.js'), 'x');
    expect((await request(running.port, { path: '/a%252eb.js' })).status).toBe(200);
    expect((await request(running.port, { path: '/%252e%252e/secret.html' })).status).toBe(404);
  });

  it('does not follow symlinks (file, folder or link inside the folder)', async (ctx) => {
    try {
      fs.symlinkSync(path.join(tmp, 'secret.html'), path.join(staticDir, 'link.html'));
      fs.symlinkSync(tmp, path.join(staticDir, 'linked-dir'), 'junction');
      fs.symlinkSync(path.join(staticDir, 'index.html'), path.join(staticDir, 'inner.html'));
    } catch (error) {
      // Nur fehlende Symlink-Rechte (Windows) überspringen; jeder andere Fehler soll scheitern.
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
      ctx.skip();
    }
    for (const p of ['/link.html', '/linked-dir/secret.html', '/inner.html']) {
      const reply = await request(running.port, { path: p });
      expect(reply.status).toBe(404);
      expect(reply.body).not.toContain('secret');
      expect(reply.body).not.toContain('<h1>');
    }
  });

  it('is consistent for upper-case paths and extensions on every platform', async () => {
    fs.writeFileSync(path.join(staticDir, 'upper.JS'), 'x');
    expect((await request(running.port, { path: '/upper.JS' })).status).toBe(200);
    // Falsche Groß-/Kleinschreibung: unter Linux nicht vorhanden, unter Windows durch realpath abgelehnt.
    for (const p of ['/INDEX.HTML', '/Assets/app.js', '/assets/APP.JS']) {
      expect((await request(running.port, { path: p })).status).toBe(404);
    }
  });

  it('keeps double slashes and absolute-form targets inside the folder', async () => {
    expect((await request(running.port, { path: '//index.html' })).status).toBe(200);
    expect((await request(running.port, { path: '//../secret.html' })).status).toBe(404);
    const absolute = await request(running.port, {
      path: `http://127.0.0.1:${String(running.port)}/index.html`,
    });
    expect([400, 404]).toContain(absolute.status);
  });
});

describe('error responses and boundaries', () => {
  it('(D-4) accepts a URL of exactly 2048 characters', async () => {
    const reply = await request(running.port, { path: `/${'a'.repeat(2047)}` });
    expect(reply.status).toBe(404);
  });

  it('(I-2) answers 500 without details for a synchronous throw and unserializable data', async () => {
    snapshotFn = () => {
      throw new Error('boom /home/marc');
    };
    const thrown = await request(running.port, { path: '/api/snapshot' });
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    snapshotFn = () => Promise.resolve(circular as unknown as DashboardSnapshot);
    const unserializable = await request(running.port, { path: '/api/snapshot' });
    for (const reply of [thrown, unserializable]) {
      expect(reply.status).toBe(500);
      expect(reply.body).toBe('{"error":"internal error"}');
      expect(reply.headers['content-type']).toBe('application/json; charset=utf-8');
    }
  });

  it('(I-5) error responses carry a charset and the log stays free of request data', async () => {
    for (const p of ['/api/other', '/missing.js', '/a%5Cb.html']) {
      const reply = await request(running.port, { path: p });
      expect(reply.headers['content-type']).toMatch(/charset=utf-8$/);
      expect(reply.body).not.toMatch(/\/|stack|at /);
    }
    expect(logs.every((l) => l.startsWith('Dashboard '))).toBe(true);
    expect(logs.join('\n')).not.toMatch(/missing|api|127\.0\.0\.1:\d+\/|Host/i);
  });

  it('(E-1, D-4) ignores a request body and keeps serving', async () => {
    const reply = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: running.port,
          method: 'POST',
          path: '/api/snapshot',
          headers: { Host: `127.0.0.1:${String(running.port)}`, 'Content-Length': '5' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end('hello');
    });
    expect(reply).toBe(405);
    expect((await request(running.port)).status).toBe(200);
  });
});
