import fs from 'node:fs';
import path from 'node:path';
import { PortfolioInputError, fail } from './guards.js';

/** Größenlimit der API-Antwort (ADR 0004, Abschnitt 5). */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const REQUEST_TIMEOUT_MS = 15_000;

export interface N8nConfig {
  url: string;
  apiKey: string;
}

const LOOPBACK_URL = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})$/;
const API_KEY = /^[\x21-\x7e]{1,512}$/;
const WORKFLOW_ID = /^[A-Za-z0-9]{1,64}$/;

/** Pfad der Konfigurationsdatei, immer außerhalb jedes Repos. */
export function configFilePath(home: string): string {
  return path.join(home, '.config', 'cc-setup', 'n8n.env');
}

/** Einfacher `KEY=value`-Parser: Leerzeilen und `#`-Kommentare werden übersprungen. */
function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const separator = line.indexOf('=');
    if (line === '' || line.startsWith('#') || separator <= 0) {
      continue;
    }
    values.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }
  return values;
}

function isLoopbackUrl(url: string): boolean {
  const match = LOOPBACK_URL.exec(url);
  const port = match === null ? 0 : Number(match[1]);
  return port >= 1 && port <= 65535;
}

function readConfigText(file: string): string {
  let fd: number | undefined;
  try {
    // Einmal öffnen, dann über denselben Deskriptor prüfen und lesen (kein TOCTOU);
    // O_NOFOLLOW: kein Symlink, O_NONBLOCK: ein FIFO blockiert das Öffnen nicht.
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
    );
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) {
      return fail('n8n config file is not a regular file.');
    }
    if ((stat.mode & 0o077) !== 0) {
      return fail('n8n config file must not be accessible by group or others (chmod 600).');
    }
    return fs.readFileSync(fd, 'utf8');
  } catch (error) {
    if (error instanceof PortfolioInputError) {
      throw error;
    }
    return fail('n8n config file is missing or unreadable.');
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

/**
 * Liest `N8N_URL` und `N8N_API_KEY` aus `~/.config/cc-setup/n8n.env`. Bricht ab, wenn die Datei
 * fehlt, keine normale Datei ist, Rechte breiter als `0600` hat oder die URL nicht
 * `http://127.0.0.1:<port>` ist. Meldungen enthalten nie Werte aus der Datei.
 */
export function loadConfig(home: string): N8nConfig {
  const values = parseEnv(readConfigText(configFilePath(home)));
  const url = values.get('N8N_URL') ?? '';
  const apiKey = values.get('N8N_API_KEY') ?? '';
  if (!isLoopbackUrl(url)) {
    return fail('N8N_URL must be http://127.0.0.1:<port>.');
  }
  if (!API_KEY.test(apiKey)) {
    return fail('N8N_API_KEY is missing or malformed.');
  }
  return { url, apiKey };
}

export function isValidWorkflowId(id: string): boolean {
  return WORKFLOW_ID.test(id);
}

/** Liest den Antwortkörper mit hartem Größenlimit (auch ohne oder mit falschem Content-Length). */
async function readLimited(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    return fail('n8n response is too large.');
  }
  if (response.body === null) {
    return '';
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      return fail('n8n response is too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Holt einen Workflow über `GET /api/v1/workflows/{id}`. Keine Weiterleitungen (der Schlüssel
 * darf nie zu einem anderen Ziel gehen), Timeout, Größenlimit. Gibt den Rohtext zurück;
 * Fehlermeldungen enthalten weder Schlüssel noch Antwortinhalt.
 */
export async function fetchWorkflowRaw(
  config: N8nConfig,
  workflowId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (!isValidWorkflowId(workflowId)) {
    return fail('Invalid workflow id.');
  }
  let response: Response;
  try {
    response = await fetchImpl(`${config.url}/api/v1/workflows/${workflowId}`, {
      headers: { 'X-N8N-API-KEY': config.apiKey, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return fail('n8n request failed (not reachable, timed out or redirected).');
  }
  if (!response.ok) {
    return fail(`n8n responded with HTTP status ${String(response.status)}.`);
  }
  try {
    return await readLimited(response);
  } catch (error) {
    if (error instanceof PortfolioInputError) {
      throw error;
    }
    return fail('n8n response could not be read.');
  }
}
