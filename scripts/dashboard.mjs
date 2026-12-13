// Startlogik für das Agenten-Dashboard (`pnpm dashboard`, scripts/agent-dashboard.cmd).
// Modi:  (ohne)  = prüfen, bauen, Dienst starten
//        --probe = nur prüfen, ob der Dienst dieses Dashboards schon läuft
//        --stop  = den laufenden Dienst dieses Repos beenden
// Exit-Codes von --probe und --stop: 0 = läuft bzw. beendet, 2 = läuft nicht, 1 = Fehler.
// Es wird nie `pnpm install` ausgeführt und nichts außerhalb des Repos verändert.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_PORT = 4317;
export const EXIT_RUNNING = 0;
// --stop: Exit-Code 0 heisst "Dienst wurde beendet" (gleicher Wert wie EXIT_RUNNING, andere Bedeutung).
export const EXIT_STOPPED = 0;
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

/** Liest die erwartete Lobby-Version aus dem Quelltext von packages/shared (kein Build nötig). */
export function readLobbyVersion(repoRoot) {
  const file = path.join(repoRoot, 'packages', 'shared', 'src', 'lobby-types.ts');
  const match = /LOBBY_SNAPSHOT_VERSION\s*=\s*(\d+)/.exec(readFileSync(file, 'utf8'));
  if (!match) throw new Error('LOBBY_SNAPSHOT_VERSION wurde nicht gefunden.');
  return Number(match[1]);
}

/**
 * Prüft den Dienst über /api/lobby: antwortet ohne GitHub-Abruf, also schnell (/api/snapshot
 * braucht über gh bis zu ~10 s). 'slow' = Verbindung steht, aber keine Antwort in der Frist; das
 * beweist nichts, deshalb entscheidet dann nur der PID-Nachweis (siehe stopDashboard).
 * @returns {Promise<'ours' | 'foreign' | 'slow' | 'down'>}
 */
export async function probeDashboard(port, version, fetchFn = fetch) {
  let response;
  try {
    response = await fetchFn(`http://127.0.0.1:${String(port)}/api/lobby`, {
      redirect: 'error',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
  } catch (error) {
    // Verbindung abgelehnt = nichts lauscht. Zeitüberschreitung = etwas lauscht, antwortet nur nicht.
    if (error?.cause?.code === 'ECONNREFUSED') return 'down';
    return error?.name === 'TimeoutError' ? 'slow' : 'foreign';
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

/** Liest die PID des Prozesses, der auf dem Port lauscht, aus der Ausgabe von `ss -ltnpH`. */
export function parseListenerPid(ssOutput) {
  const match = /pid=(\d+)/.exec(ssOutput);
  return match ? Number(match[1]) : null;
}

const SERVICE_ENTRY = 'dist/server/main.js';
const procIo = {
  readFile: (file) => readFileSync(file, 'utf8'),
  listDir: (dir) => readdirSync(dir),
  readLink: (file) => readlinkSync(file),
};

/** Inodes aller lauschenden TCP-Sockets (Zustand 0A) auf dem Port, aus /proc/net/tcp und tcp6. */
function listeningInodes(port, io) {
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0');
  const inodes = new Set();
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = '';
    try {
      text = io.readFile(table);
    } catch {
      continue; // Tabelle nicht lesbar (z. B. IPv6 aus): die andere kann trotzdem reichen.
    }
    for (const line of text.split('\n')) {
      const cols = line.trim().split(/\s+/);
      if (cols[3] === '0A' && cols[1]?.endsWith(`:${hexPort}`)) inodes.add(cols[9]);
    }
  }
  return inodes;
}

/**
 * Ersatz für `ss`: sucht den Prozess, der (a) den Port-Socket hält, (b) die Dienst-Startdatei
 * ausführt und (c) im Verzeichnis dieses Repos läuft. Liest nur /proc, kein externes Programm.
 */
export function findServicePidInProc(port, appDir, io = procIo) {
  try {
    const inodes = listeningInodes(port, io);
    if (inodes.size === 0) return null;
    for (const entry of io.listDir('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        const args = io.readFile(`/proc/${entry}/cmdline`).split('\0');
        if (!args.includes(SERVICE_ENTRY) || io.readLink(`/proc/${entry}/cwd`) !== appDir) continue;
        const holdsSocket = io
          .listDir(`/proc/${entry}/fd`)
          .some((fd) =>
            inodes.has(/^socket:\[(\d+)\]$/.exec(io.readLink(`/proc/${entry}/fd/${fd}`))?.[1]),
          );
        if (holdsSocket) return Number(entry);
      } catch {
        continue; // Prozess beendet oder nicht lesbar: nicht unser Kandidat.
      }
    }
  } catch {
    return null;
  }
  return null;
}

function listenerPid(port, appDir) {
  const result = spawnSync('ss', ['-ltnpH', `sport = :${String(port)}`], { encoding: 'utf8' });
  const pid = result.status === 0 ? parseListenerPid(result.stdout) : null;
  return pid ?? findServicePidInProc(port, appDir);
}

/** Gehört der Prozess zu diesem Repo? Gleiche Startdatei und gleiches Arbeitsverzeichnis. */
function isOurService(pid, appDir) {
  try {
    const args = readFileSync(`/proc/${String(pid)}/cmdline`, 'utf8').split('\0');
    return (
      args.includes('dist/server/main.js') && readlinkSync(`/proc/${String(pid)}/cwd`) === appDir
    );
  } catch {
    return false;
  }
}

/**
 * Beendet den Dienst dieses Repos (nur wenn Port UND Prozess zu ihm passen).
 * @returns {Promise<number>} Exit-Code
 */
export async function stopDashboard(repoRoot, port, version, deps = {}) {
  const {
    probe = probeDashboard,
    findPid = listenerPid,
    isOurs = isOurService,
    kill = (pid) => process.kill(pid, 'SIGTERM'),
    log = (m) => process.stdout.write(`${m}\n`),
    fail = (m) => process.stderr.write(`${m}\n`),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = deps;
  const state = await probe(port, version);
  if (state === 'down') {
    log('Das Dashboard läuft nicht.');
    return EXIT_NOT_RUNNING;
  }
  const appDir = path.join(repoRoot, 'apps', 'agent-dashboard');
  const pid = state === 'ours' || state === 'slow' ? findPid(port, appDir) : null;
  if (pid === null || !isOurs(pid, appDir)) {
    fail(
      `Auf Port ${String(port)} lauscht kein Dashboard-Dienst dieses Repos. Es wird nichts beendet. ` +
        `(Probe: ${state}, PID: ${pid === null ? 'nicht gefunden' : String(pid)}, Verzeichnis: ${appDir})`,
    );
    return EXIT_ERROR;
  }
  kill(pid);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await probe(port, version)) === 'down') {
      log('Das Dashboard wurde beendet.');
      return EXIT_STOPPED;
    }
    await sleep(250);
  }
  fail('Das Dashboard reagiert nicht auf das Beenden.');
  return EXIT_ERROR;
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
  const stopOnly = argv.includes('--stop');

  const problem = checkRepo(repoRoot) ?? checkDeps(repoRoot);
  if (problem) {
    fail(problem);
    return EXIT_ERROR;
  }
  let port;
  let version;
  try {
    port = parsePort(env.DASHBOARD_PORT);
    version = readLobbyVersion(repoRoot);
  } catch (error) {
    fail(error.message);
    return EXIT_ERROR;
  }

  if (stopOnly) return stopDashboard(repoRoot, port, version, { ...deps, probe });

  const state = await probe(port, version);
  if (state === 'foreign' || state === 'slow') {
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
