// Startlogik für das Agenten-Dashboard (`pnpm dashboard`, scripts/agent-dashboard.cmd).
// Modi:  (ohne)  = prüfen, bauen, Dienst starten
//        --probe = nur prüfen, ob der Dienst dieses Dashboards schon läuft
// Exit-Codes von --probe: 0 = läuft, 2 = läuft nicht, 1 = Fehler (z. B. Port belegt).
// Es wird nie `pnpm install` ausgeführt und nichts außerhalb des Repos verändert.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 4317;
export const EXIT_RUNNING = 0;
export const EXIT_ERROR = 1;
export const EXIT_NOT_RUNNING = 2;
const PROBE_TIMEOUT_MS = 2000;
const DASHBOARD_PACKAGE = '@cc-setup/agent-dashboard';

/** Gleiche Regel wie `parsePort` im Dienst: nur Ziffern, 1024-65535. */
export function parsePort(value) {
  if (value === undefined) return DEFAULT_PORT;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : NaN;
  if (!(port >= 1024 && port <= 65535)) {
    throw new Error('DASHBOARD_PORT muss eine ganze Zahl zwischen 1024 und 65535 sein.');
  }
  return port;
}

/** Liest die erwartete Snapshot-Version aus dem Quelltext von packages/shared (kein Build nötig). */
export function readSnapshotVersion(repoRoot) {
  const file = path.join(repoRoot, 'packages', 'shared', 'src', 'dashboard-types.ts');
  const match = /DASHBOARD_SNAPSHOT_VERSION\s*=\s*(\d+)/.exec(readFileSync(file, 'utf8'));
  if (!match) throw new Error('DASHBOARD_SNAPSHOT_VERSION wurde nicht gefunden.');
  return Number(match[1]);
}

/** @returns {Promise<'ours' | 'foreign' | 'down'>} */
export async function probeDashboard(port, version, fetchFn = fetch) {
  let response;
  try {
    response = await fetchFn(`http://127.0.0.1:${String(port)}/api/snapshot`, {
      redirect: 'error',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (error) {
    // Verbindung abgelehnt = nichts lauscht. Zeitüberschreitung o. ä. = etwas antwortet seltsam.
    return error?.cause?.code === 'ECONNREFUSED' ? 'down' : 'foreign';
  }
  try {
    const body = await response.json();
    return response.ok && body?.version === version ? 'ours' : 'foreign';
  } catch {
    return 'foreign';
  }
}

export function checkRepo(repoRoot, exists = existsSync, read = readFileSync) {
  const file = path.join(repoRoot, 'package.json');
  try {
    if (exists(file) && JSON.parse(read(file, 'utf8')).name === 'cc-setup') return null;
  } catch {
    // unlesbare package.json zählt wie "nicht gefunden"
  }
  return `Im Ordner ${repoRoot} wurde kein CC-Setup-Repo gefunden (package.json fehlt). Bitte eine Verknüpfung zu scripts/agent-dashboard.cmd anlegen, nicht die Datei kopieren.`;
}

export function checkDeps(repoRoot, exists = existsSync) {
  const needed = [
    path.join(repoRoot, 'node_modules'),
    path.join(repoRoot, 'apps', 'agent-dashboard', 'node_modules'),
  ];
  if (needed.every((dir) => exists(dir))) return null;
  return 'Abhängigkeiten fehlen. Bitte einmal im Repo ausführen: pnpm install --frozen-lockfile';
}

export function branchWarning(branch) {
  if (branch === 'main') return null;
  const shown = branch === '' ? 'kein Branch (detached HEAD)' : `Branch "${branch}"`;
  return `WARNUNG: Ausgecheckt ist ${shown}, nicht "main". Das Dashboard führt den Code dieser Arbeitskopie aus.`;
}

function currentBranch(repoRoot) {
  const result = spawnSync('git', ['-C', repoRoot, 'branch', '--show-current'], {
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function run(command, args, cwd) {
  // Auf Windows sind pnpm/corepack .cmd-Dateien und brauchen eine Shell; die Argumente sind fest.
  return spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
}

/**
 * @param {string[]} argv
 * @param {object} deps  ersetzbar für Tests
 * @returns {Promise<number>} Exit-Code
 */
export async function main(argv, deps = {}) {
  const {
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    env = process.env,
    log = (m) => process.stdout.write(`${m}\n`),
    fail = (m) => process.stderr.write(`${m}\n`),
    probe = probeDashboard,
    branch = currentBranch,
    runCommand = run,
  } = deps;
  const probeOnly = argv.includes('--probe');

  const problem = checkRepo(repoRoot) ?? checkDeps(repoRoot);
  if (problem) {
    fail(problem);
    return EXIT_ERROR;
  }
  let port;
  let version;
  try {
    port = parsePort(env.DASHBOARD_PORT);
    version = readSnapshotVersion(repoRoot);
  } catch (error) {
    fail(error.message);
    return EXIT_ERROR;
  }

  const state = await probe(port, version);
  if (state === 'foreign') {
    fail(
      `Port ${String(port)} ist von einem anderen Programm belegt. Es wird nichts gestartet oder geöffnet.`,
    );
    return EXIT_ERROR;
  }
  if (state === 'ours') {
    log(`Das Dashboard läuft bereits auf http://127.0.0.1:${String(port)}/.`);
    return EXIT_RUNNING;
  }
  if (probeOnly) return EXIT_NOT_RUNNING;

  const warning = branchWarning(branch(repoRoot));
  if (warning) log(warning);

  const build = runCommand(
    'pnpm',
    ['exec', 'turbo', 'run', 'build', `--filter=${DASHBOARD_PACKAGE}`],
    repoRoot,
  );
  if (build.status !== 0) {
    fail('Der Build ist fehlgeschlagen (siehe Meldungen oben).');
    return EXIT_ERROR;
  }
  const appDir = path.join(repoRoot, 'apps', 'agent-dashboard');
  const result = runCommand('node', ['dist/server/main.js'], appDir);
  return result.status ?? EXIT_ERROR;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
