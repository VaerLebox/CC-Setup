import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DashboardSnapshot, LobbySnapshot } from '@cc-setup/shared';
import { lobbyEtag } from './lobby-source.js';
import { readStaticFile } from './static-files.js';

export const BIND_ADDRESS = '127.0.0.1';
const MAX_URL_LENGTH = 2048;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_LOBBY_BYTES = 64 * 1024;
const LOBBY_ORIGIN = 'http://tauri.localhost';

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface DashboardOptions {
  /** Liefert den Snapshot (echte Quelle: #16). */
  getSnapshot: () => Promise<DashboardSnapshot>;
  /** Fester Ordner mit dem Oberflächen-Build, nie aus einer Anfrage abgeleitet. */
  staticDir: string;
  /** Liefert den Lobby-Zustand (#159); ohne Angabe gibt es `/api/lobby` nicht. */
  getLobby?: () => Promise<LobbySnapshot>;
  port: number;
  log: (message: string) => void;
}

export interface RunningDashboard {
  server: http.Server;
  port: number;
  close: () => Promise<void>;
}

function send(
  res: http.ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
) {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(body);
}

function sendText(res: http.ServerResponse, status: number) {
  send(res, status, 'text/plain; charset=utf-8', http.STATUS_CODES[status] ?? 'Error');
}

async function handleSnapshot(res: http.ServerResponse, options: DashboardOptions) {
  try {
    const body = JSON.stringify(await options.getSnapshot());
    send(res, 200, 'application/json; charset=utf-8', body);
  } catch {
    // Absichtlich ohne Details: weder Antwort noch Log nennen die Ursache (I-2, R-1).
    send(res, 500, 'application/json; charset=utf-8', '{"error":"internal error"}');
  }
}

/** `If-None-Match` trifft, wenn `*` oder ein Eintrag (schwach oder stark) dem ETag entspricht. */
function matchesEtag(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  return header.split(',').some((part) => {
    const value = part.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
}

async function handleLobby(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  getLobby: () => Promise<LobbySnapshot>,
) {
  try {
    const snapshot = await getLobby();
    const body = JSON.stringify(snapshot);
    if (Buffer.byteLength(body) > MAX_LOBBY_BYTES) throw new Error('response too large');
    const etag = lobbyEtag(snapshot);
    res.setHeader('ETag', etag);
    if (matchesEtag(req.headers['if-none-match'], etag)) {
      res.writeHead(304);
      res.end();
      return;
    }
    send(res, 200, 'application/json; charset=utf-8', body);
  } catch {
    // Absichtlich ohne Details (I-3).
    send(res, 500, 'application/json; charset=utf-8', '{"error":"internal error"}');
  }
}

async function handle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options: DashboardOptions,
  port: number,
) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const url = req.url ?? '';
  const pathname = url.split('?')[0] ?? '';
  const isApi = pathname === '/api' || pathname.startsWith('/api/');
  if (isApi) res.setHeader('Cache-Control', 'no-store');

  if (req.headers.host !== `${BIND_ADDRESS}:${String(port)}`) {
    sendText(res, 403);
    return;
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendText(res, 405);
    return;
  }
  if (url.length > MAX_URL_LENGTH) {
    sendText(res, 414);
    return;
  }

  if (isApi) {
    const isLobby = pathname === '/api/lobby' && options.getLobby !== undefined;
    if (isLobby) res.setHeader('Vary', 'Origin');
    // CORS nur für GET /api/lobby und genau diesen Ursprung (S-1); die Host-Prüfung kam schon.
    const corsAllowed = isLobby && req.headers.origin === LOBBY_ORIGIN;
    const site = req.headers['sec-fetch-site'];
    const siteAllowed =
      site === undefined ||
      site === 'same-origin' ||
      site === 'none' ||
      (corsAllowed && site === 'cross-site');
    if (!siteAllowed) {
      sendText(res, 403);
      return;
    }
    if (corsAllowed) res.setHeader('Access-Control-Allow-Origin', LOBBY_ORIGIN);
    if (pathname === '/api/snapshot') await handleSnapshot(res, options);
    else if (isLobby && options.getLobby) await handleLobby(req, res, options.getLobby);
    else sendText(res, 404);
    return;
  }

  const file = await readStaticFile(options.staticDir, pathname);
  if (file.status === 200) send(res, 200, file.contentType, file.body);
  else sendText(res, file.status);
}

/** Startet den Server; scheitert bei belegtem Port, ohne auf einen anderen Port auszuweichen. */
export function startDashboard(options: DashboardOptions): Promise<RunningDashboard> {
  const server = http.createServer(
    { headersTimeout: REQUEST_TIMEOUT_MS, requestTimeout: REQUEST_TIMEOUT_MS },
    (req, res) => {
      const { port } = server.address() as AddressInfo;
      handle(req, res, options, port).catch(() => {
        if (!res.headersSent) sendText(res, 500);
        else res.end();
      });
    },
  );

  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        new Error(
          error.code === 'EADDRINUSE'
            ? `Port ${String(options.port)} is already in use`
            : 'Dashboard server could not start',
        ),
      );
    });
    server.listen(options.port, BIND_ADDRESS, () => {
      const address = server.address() as AddressInfo;
      options.log(`Dashboard listening on http://${address.address}:${String(address.port)}`);
      resolve({
        server,
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => {
              options.log('Dashboard stopped');
              done();
            });
            server.closeAllConnections();
          }),
      });
    });
  });
}
