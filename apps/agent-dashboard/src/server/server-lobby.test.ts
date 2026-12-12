import http from 'node:http';
import os from 'node:os';
import { LOBBY_SNAPSHOT_VERSION, type LobbySnapshot } from '@cc-setup/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lobbyEtag } from './lobby-source.js';
import { startDashboard, type RunningDashboard } from './server.js';

const TAURI = 'http://tauri.localhost';
const SNAPSHOT: LobbySnapshot = {
  version: LOBBY_SNAPSHOT_VERSION,
  generatedAt: '2026-12-12T10:00:00.000Z',
  active: [],
  idle: [{ name: 'backend' }],
  errors: [],
};

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  headers: Record<string, string> = {},
  options: { method?: string; path?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: options.path ?? '/api/lobby',
        method: options.method ?? 'GET',
        headers: { Host: `127.0.0.1:${String(port)}`, ...headers },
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

let running: RunningDashboard;
let lobby: () => Promise<LobbySnapshot>;
let calls = 0;

beforeAll(async () => {
  lobby = () => {
    calls++;
    return Promise.resolve({ ...SNAPSHOT, generatedAt: new Date().toISOString() });
  };
  running = await startDashboard({
    getSnapshot: () => Promise.reject(new Error('unused')),
    getLobby: () => lobby(),
    staticDir: os.tmpdir(),
    port: 0,
    log: () => {},
  });
});
afterAll(async () => {
  await running.close();
});

function get(headers: Record<string, string> = {}, options = {}) {
  return request(running.port, headers, options);
}

describe('GET /api/lobby', () => {
  it('returns the LobbySnapshot as JSON with the unchanged security headers', async () => {
    const reply = await get();
    expect(reply.status).toBe(200);
    expect(reply.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['content-security-policy']).toContain("default-src 'self'");
    expect(reply.headers['vary']).toBe('Origin');
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
    expect((JSON.parse(reply.body) as LobbySnapshot).version).toBe(LOBBY_SNAPSHOT_VERSION);
  });

  it('(S-1) checks the Host before any CORS logic', async () => {
    const reply = await get({
      Host: 'evil.example',
      Origin: TAURI,
      'Sec-Fetch-Site': 'cross-site',
    });
    expect(reply.status).toBe(403);
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('(S-1) allows CORS for exactly http://tauri.localhost with cross-site', async () => {
    const reply = await get({ Origin: TAURI, 'Sec-Fetch-Site': 'cross-site' });
    expect(reply.status).toBe(200);
    expect(reply.headers['access-control-allow-origin']).toBe(TAURI);
    expect(reply.headers['vary']).toBe('Origin');
    expect(reply.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it.each([
    ['null', 'null'],
    ['https scheme', 'https://tauri.localhost'],
    ['suffix', 'http://tauri.localhost.evil.example'],
    ['prefix', 'http://evil.tauri.localhost'],
    ['trailing slash', 'http://tauri.localhost/'],
    ['other origin', 'https://evil.example'],
  ])('(S-1) rejects %s origin that is cross-site with 403', async (_name, origin) => {
    const reply = await get({ Origin: origin, 'Sec-Fetch-Site': 'cross-site' });
    expect(reply.status).toBe(403);
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('(S-1) rejects a foreign origin that is same-site with 403', async () => {
    const reply = await get({ Origin: 'http://evil.localhost', 'Sec-Fetch-Site': 'same-site' });
    expect(reply.status).toBe(403);
  });

  it('(S-1) tauri origin with same-site stays 403 (cross-site only)', async () => {
    const reply = await get({ Origin: TAURI, 'Sec-Fetch-Site': 'same-site' });
    expect(reply.status).toBe(403);
  });

  it('(S-1) a foreign origin without Sec-Fetch-Site gets no CORS header', async () => {
    const reply = await get({ Origin: 'https://evil.example' });
    expect(reply.status).toBe(200);
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('(S-1) cross-site is not allowed for other endpoints even from the tauri origin', async () => {
    for (const p of ['/api/snapshot', '/api/other', '/api/lobby/x']) {
      const reply = await get({ Origin: TAURI, 'Sec-Fetch-Site': 'cross-site' }, { path: p });
      expect(reply.status).toBe(403);
      expect(reply.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('(S-1) OPTIONS stays 405 without CORS headers', async () => {
    const reply = await get(
      { Origin: TAURI, 'Access-Control-Request-Method': 'GET' },
      { method: 'OPTIONS' },
    );
    expect(reply.status).toBe(405);
    expect(reply.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only GET (POST is 405)', async () => {
    expect((await get({}, { method: 'POST' })).status).toBe(405);
  });

  it('(D-4) sends an ETag and answers If-None-Match with 304 and no body', async () => {
    const first = await get();
    const etag = first.headers['etag'];
    expect(etag).toBe(lobbyEtag(JSON.parse(first.body) as LobbySnapshot));
    const second = await get({ 'If-None-Match': etag ?? '' });
    expect(second.status).toBe(304);
    expect(second.body).toBe('');
    expect(second.headers['etag']).toBe(etag);
    expect(second.headers['cache-control']).toBe('no-store');
  });

  it('(D-4) 304 carries the CORS headers for the tauri origin; mismatching ETag gets 200', async () => {
    const etag = (await get()).headers['etag'] ?? '';
    const cors = { Origin: TAURI, 'Sec-Fetch-Site': 'cross-site' };
    const hit = await get({ ...cors, 'If-None-Match': `W/${etag}, "other"` });
    expect(hit.status).toBe(304);
    expect(hit.headers['access-control-allow-origin']).toBe(TAURI);
    expect((await get({ 'If-None-Match': '"other"' })).status).toBe(200);
    expect((await get({ 'If-None-Match': '*' })).status).toBe(304);
  });

  it('answers 500 without details when the source fails', async () => {
    const original = lobby;
    lobby = () => Promise.reject(new Error('/home/marc/secret'));
    const reply = await get();
    lobby = original;
    expect(reply.status).toBe(500);
    expect(reply.body).not.toContain('/home');
  });

  it('answers at most 64 KiB, otherwise 500', async () => {
    const original = lobby;
    lobby = () =>
      Promise.resolve({
        ...SNAPSHOT,
        idle: Array.from({ length: 5000 }, (_, i) => ({ name: `agent-${String(i)}` })),
      });
    const reply = await get();
    lobby = original;
    expect(reply.status).toBe(500);
    expect(reply.body.length).toBeLessThan(100);
  });

  it('calls the source once per request', async () => {
    const before = calls;
    await get();
    expect(calls).toBe(before + 1);
  });
});

describe('without a lobby source', () => {
  it('answers 404', async () => {
    const bare = await startDashboard({
      getSnapshot: () => Promise.reject(new Error('unused')),
      staticDir: os.tmpdir(),
      port: 0,
      log: () => {},
    });
    const reply = await request(bare.port);
    await bare.close();
    expect(reply.status).toBe(404);
  });
});
