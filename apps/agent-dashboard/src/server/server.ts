import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DashboardSnapshot } from '@cc-setup/shared';
import { readStaticFile } from './static-files.js';

export const BIND_ADDRESS = '127.0.0.1';
const MAX_URL_LENGTH = 2048;
const REQUEST_TIMEOUT_MS = 10_000;

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface DashboardOptions {
  /** Liefert den Snapshot (echte Quelle: #16). */
  getSnapshot: () => Promise<DashboardSnapshot>;
  /** Fester Ordner mit dem Oberflächen-Build, nie aus einer Anfrage abgeleitet. */
  staticDir: string;
  port: number;
  log: (message: string) => void;
}

export interface RunningDashboard {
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
    res.setHeader('Cache-Control', 'no-store');
    send(res, 200, 'application/json; charset=utf-8', body);
  } catch {
    // Absichtlich ohne Details: weder Antwort noch Log nennen die Ursache (I-2, R-1).
    res.setHeader('Cache-Control', 'no-store');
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

  if (req.headers.host !== `${BIND_ADDRESS}:${String(port)}`) {
    sendText(res, 403);
    return;
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendText(res, 405);
    return;
  }
  const url = req.url ?? '';
  if (url.length > MAX_URL_LENGTH) {
    sendText(res, 414);
    return;
  }

  const pathname = url.split('?')[0] ?? '';
  if (pathname.startsWith('/api/')) {
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      sendText(res, 403);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === '/api/snapshot') await handleSnapshot(res, options);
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
