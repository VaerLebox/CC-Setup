// Installiert bzw. aktualisiert die Agenten-Lobby (`pnpm lobby:install`, Issue #162, Bedrohungsmodell E-5).
// Lädt das Artefakt "agent-lobby" des letzten erfolgreichen CI-Laufs auf main, prüft die SHA-256-Prüfsumme
// und kopiert NUR agent-lobby.exe nach %LOCALAPPDATA%\ClaudeAgents\lobby\ (dazu version.txt).
// Das Repo kommt aus `gh repo view`, nie aus Argumenten oder Umgebung.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ARTIFACT_NAME = 'agent-lobby';
export const EXE_NAME = 'agent-lobby.exe';
export const WORKFLOW = 'ci.yml';
const RUN_FIELDS = 'databaseId,headSha,headBranch,event,conclusion';

class InstallError extends Error {}

function defaultGh(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8' });
  return { status: result.status ?? 1, stdout: result.stdout ?? '' };
}

/** Ermittelt %LOCALAPPDATA% als WSL-Pfad (cmd.exe + wslpath), plus \ClaudeAgents\lobby. */
export function defaultTargetDir() {
  const cmd = spawnSync('cmd.exe', ['/c', 'echo %LOCALAPPDATA%'], {
    encoding: 'utf8',
    cwd: '/mnt/c',
  });
  const windowsPath = (cmd.stdout ?? '').trim();
  if (cmd.status !== 0 || windowsPath === '' || windowsPath.includes('%')) {
    throw new InstallError(
      'Der Windows-Ordner %LOCALAPPDATA% konnte nicht ermittelt werden (läuft das in WSL?).',
    );
  }
  const converted = spawnSync('wslpath', ['-u', windowsPath], { encoding: 'utf8' });
  const base = (converted.stdout ?? '').trim();
  if (converted.status !== 0 || !path.isAbsolute(base)) {
    throw new InstallError(`Der Pfad ${windowsPath} konnte nicht nach WSL umgewandelt werden.`);
  }
  return path.join(base, 'ClaudeAgents', 'lobby');
}

/** Liest den Hash aus einer Zeile "<hash>  agent-lobby.exe" (sha256sum-Format). */
export function parseChecksum(text) {
  const match = /^([0-9a-fA-F]{64})[ \t]+\*?(?:\S*[\\/])?agent-lobby\.exe[ \t]*$/m.exec(text);
  return match ? match[1].toLowerCase() : null;
}

function ghJson(gh, args, what) {
  const result = gh(args);
  if (result.status !== 0) {
    throw new InstallError(
      `${what} ist fehlgeschlagen. Ist gh angemeldet (Befehl: gh auth status) und liegt dieser Ordner im CC-Setup-Repo?`,
    );
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new InstallError(`${what}: unerwartete Antwort von gh.`);
  }
}

function checkRun(run, label) {
  if (run?.headBranch !== 'main' || run.event !== 'push' || run.conclusion !== 'success') {
    throw new InstallError(
      `${label} ist kein erfolgreicher Lauf auf main (Branch ${String(run?.headBranch)}, Ereignis ${String(run?.event)}, Ergebnis ${String(run?.conclusion)}). Es wird nichts installiert.`,
    );
  }
}

function findRunId(gh, repo) {
  const list = ghJson(
    gh,
    [
      'run',
      'list',
      '-R',
      repo,
      '--workflow',
      WORKFLOW,
      '--branch',
      'main',
      '--event',
      'push',
      '--status',
      'success',
      '--limit',
      '1',
      '--json',
      RUN_FIELDS,
    ],
    'gh run list',
  );
  if (!Array.isArray(list) || list.length === 0) {
    throw new InstallError(
      'Es gibt keinen erfolgreichen CI-Lauf auf main. Bitte zuerst auf einen grünen Lauf warten.',
    );
  }
  checkRun(list[0], 'Der gefundene Lauf');
  const runId = String(list[0].databaseId);
  if (!/^\d+$/.test(runId)) throw new InstallError('Ungültige Lauf-ID.');
  const run = ghJson(gh, ['run', 'view', runId, '-R', repo, '--json', RUN_FIELDS], 'gh run view');
  checkRun(run, `Lauf ${runId}`);
  return { runId, sha: String(run.headSha) };
}

function downloadVerified(gh, repo, runId, temp) {
  const download = gh(['run', 'download', runId, '-R', repo, '-n', ARTIFACT_NAME, '-D', temp]);
  const exe = path.join(temp, EXE_NAME);
  const sumFile = path.join(temp, `${EXE_NAME}.sha256`);
  if (download.status !== 0 || !existsSync(exe) || !existsSync(sumFile)) {
    throw new InstallError(
      `Das Artefakt "${ARTIFACT_NAME}" fehlt in Lauf ${runId} (Artefakte laufen nach 30 Tagen ab). Es wird nichts installiert.`,
    );
  }
  const expected = parseChecksum(readFileSync(sumFile, 'utf8'));
  const actual = createHash('sha256').update(readFileSync(exe)).digest('hex');
  if (expected === null || expected !== actual) {
    throw new InstallError(
      'Die Prüfsumme von agent-lobby.exe stimmt nicht. Es wird nichts installiert.',
    );
  }
  return exe;
}

function install(exe, targetDir) {
  mkdirSync(targetDir, { recursive: true });
  const staged = path.join(targetDir, `${EXE_NAME}.new`);
  try {
    copyFileSync(exe, staged);
    renameSync(staged, path.join(targetDir, EXE_NAME));
  } catch (error) {
    rmSync(staged, { force: true });
    throw new InstallError(
      `agent-lobby.exe konnte nicht ersetzt werden (läuft die Lobby noch? Bitte beenden): ${error.message}`,
    );
  }
}

/**
 * @param {{ gh?: (args: string[]) => { status: number, stdout: string }, targetDir?: string, log?: (m: string) => void, fail?: (m: string) => void }} deps
 * @returns {number} Exit-Code
 */
export function main(deps = {}) {
  const gh = deps.gh ?? defaultGh;
  const log = deps.log ?? ((m) => console.log(m));
  const fail = deps.fail ?? ((m) => console.error(m));
  let temp;
  try {
    const targetDir = deps.targetDir ?? defaultTargetDir();
    const repo = ghJson(
      gh,
      ['repo', 'view', '--json', 'nameWithOwner'],
      'gh repo view',
    ).nameWithOwner;
    if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      throw new InstallError('gh repo view lieferte keinen gültigen Repo-Namen.');
    }
    const { runId, sha } = findRunId(gh, repo);
    temp = mkdtempSync(path.join(tmpdir(), 'lobby-install-'));
    install(downloadVerified(gh, repo, runId, temp), targetDir);
    writeFileSync(path.join(targetDir, 'version.txt'), `run=${runId}\ncommit=${sha}\n`);
    log(`Installiert: ${path.join(targetDir, EXE_NAME)} (CI-Lauf ${runId}, Commit ${sha}).`);
    return 0;
  } catch (error) {
    if (!(error instanceof InstallError)) throw error;
    fail(`FEHLER: ${error.message}`);
    return 1;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
