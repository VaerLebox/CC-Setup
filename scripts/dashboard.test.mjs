import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  branchWarning,
  checkDeps,
  checkRepo,
  DEFAULT_PORT,
  EXIT_ERROR,
  EXIT_NOT_RUNNING,
  EXIT_RUNNING,
  EXIT_STOPPED,
  findServicePidInProc,
  main,
  parseListenerPid,
  parsePort,
  probeDashboard,
  readLobbyVersion,
  stopDashboard,
} from './dashboard.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(repoRoot, ...parts), 'utf8');

/** Startet einen Test-Server auf einem freien Port und gibt Port + close zurück. */
async function listen(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

function harness(overrides = {}) {
  const out = { log: [], fail: [], commands: [] };
  const deps = {
    repoRoot,
    env: {},
    log: (m) => out.log.push(m),
    fail: (m) => out.fail.push(m),
    probe: () => Promise.resolve('down'),
    branch: () => 'main',
    runCommand: (command, args) => {
      out.commands.push([command, ...args]);
      return { status: 0 };
    },
    ...overrides,
  };
  return { out, deps };
}

describe('parsePort', () => {
  it('nutzt den Standardport und prüft Eingaben', () => {
    assert.equal(parsePort(undefined), DEFAULT_PORT);
    assert.equal(parsePort('5000'), 5000);
    for (const bad of ['80', '70000', 'abc', '5000 ', '-1']) assert.throws(() => parsePort(bad));
  });

  it('stimmt mit dem Standardport des Dienstes überein', () => {
    const config = read('apps', 'agent-dashboard', 'src', 'server', 'config.ts');
    assert.match(config, new RegExp(`DEFAULT_PORT = ${String(DEFAULT_PORT)};`));
  });
});

describe('stopDashboard bei langsamer Probe', () => {
  it('beendet den Dienst, wenn PID, Startdatei und Verzeichnis passen', async () => {
    const states = ['slow', 'down'];
    const killed = [];
    const code = await stopDashboard(repoRoot, 4317, 1, {
      probe: () => Promise.resolve(states.shift()),
      findPid: () => 42,
      isOurs: () => true,
      kill: (pid) => killed.push(pid),
      log: () => {},
      fail: () => {},
      sleep: () => Promise.resolve(),
    });
    assert.equal(code, EXIT_STOPPED);
    assert.deepEqual(killed, [42]);
  });

  it('beendet nichts, wenn bei langsamer Probe kein passender Prozess gefunden wird', async () => {
    const killed = [];
    const code = await stopDashboard(repoRoot, 4317, 1, {
      probe: () => Promise.resolve('slow'),
      findPid: () => null,
      isOurs: () => false,
      kill: (pid) => killed.push(pid),
      log: () => {},
      fail: () => {},
    });
    assert.equal(code, EXIT_ERROR);
    assert.deepEqual(killed, []);
  });
});

describe('probeDashboard', () => {
  it('erkennt den eigenen Dienst an der Snapshot-Version', async () => {
    const s = await listen((req, res) => res.end(JSON.stringify({ version: 1 })));
    assert.equal(await probeDashboard(s.port, 1), 'ours');
    await s.close();
  });

  it('meldet fremdes Programm bei falscher Version, Nicht-JSON oder Fehlerstatus', async () => {
    const bodies = [
      [200, JSON.stringify({ version: 99 })],
      [200, '<html>hallo</html>'],
      [500, JSON.stringify({ version: 1 })],
    ];
    for (const [status, body] of bodies) {
      const s = await listen((req, res) => {
        res.statusCode = status;
        res.end(body);
      });
      assert.equal(await probeDashboard(s.port, 1), 'foreign');
      await s.close();
    }
  });

  it('behandelt Weiterleitungen als fremd (redirect: error)', async () => {
    const s = await listen((req, res) => {
      res.statusCode = 302;
      res.setHeader('location', '/anderswo');
      res.end();
    });
    assert.equal(await probeDashboard(s.port, 1), 'foreign');
    await s.close();
  });

  it('fragt den schnellen Endpunkt /api/lobby ab, nicht /api/snapshot', async () => {
    let url = '';
    const s = await listen((req, res) => {
      url = req.url;
      res.end(JSON.stringify({ version: 1 }));
    });
    await probeDashboard(s.port, 1);
    await s.close();
    assert.equal(url, '/api/lobby');
  });

  it('meldet "slow" (nicht "foreign"), wenn der Dienst nicht rechtzeitig antwortet', async () => {
    const s = await listen(() => {});
    const timeoutFetch = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
    assert.equal(await probeDashboard(s.port, 1, timeoutFetch), 'slow');
    await s.close();
  });

  it('meldet "down", wenn nichts lauscht', async () => {
    const s = await listen((req, res) => res.end());
    const { port } = s;
    await s.close();
    assert.equal(await probeDashboard(port, 1), 'down');
  });
});

describe('Vorprüfungen', () => {
  it('Repo-Pfad ohne CC-Setup-package.json bricht mit deutscher Meldung ab', () => {
    assert.equal(checkRepo(repoRoot), null);
    assert.match(
      checkRepo('/nirgendwo', () => false),
      /kein CC-Setup-Repo/,
    );
    assert.match(
      checkRepo(
        '/x',
        () => true,
        () => '{"name":"anderes"}',
      ),
      /Verknüpfung/,
    );
  });

  it('fehlende Abhängigkeiten nennen den Installationsbefehl, ohne zu installieren', () => {
    assert.equal(
      checkDeps('/r', () => true),
      null,
    );
    assert.match(
      checkDeps('/r', () => false),
      /pnpm install --frozen-lockfile/,
    );
  });

  it('warnt, wenn nicht main ausgecheckt ist', () => {
    assert.equal(branchWarning('main'), null);
    assert.match(branchWarning('feat/12-x'), /feat\/12-x.*nicht "main"/);
    assert.match(branchWarning(''), /detached HEAD/);
  });

  it('liest die Lobby-Version aus packages/shared', () => {
    assert.equal(readLobbyVersion(repoRoot), 1);
  });
});

describe('main', () => {
  it('startet nicht ein zweites Mal, wenn der Dienst schon läuft', async () => {
    const { out, deps } = harness({ probe: () => Promise.resolve('ours') });
    assert.equal(await main([], deps), EXIT_RUNNING);
    assert.deepEqual(out.commands, []);
    assert.match(out.log.join(), /läuft bereits auf http:\/\/127\.0\.0\.1:4317\//);
  });

  it('--probe meldet "läuft nicht", ohne zu bauen oder zu starten', async () => {
    const { out, deps } = harness();
    assert.equal(await main(['--probe'], deps), EXIT_NOT_RUNNING);
    assert.deepEqual(out.commands, []);
  });

  it('bricht bei belegtem Port durch fremdes Programm ab', async () => {
    const { out, deps } = harness({ probe: () => Promise.resolve('foreign') });
    assert.equal(await main([], deps), EXIT_ERROR);
    assert.deepEqual(out.commands, []);
    assert.match(out.fail.join(), /Port 4317 ist von einem anderen Programm belegt/);
  });

  it('bricht ohne Abhängigkeiten ab und führt kein pnpm install aus', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-'));
    try {
      writeFileSync(path.join(dir, 'package.json'), '{"name":"cc-setup"}');
      const { out, deps } = harness({ repoRoot: dir });
      assert.equal(await main([], deps), EXIT_ERROR);
      assert.deepEqual(out.commands, []);
      assert.match(out.fail.join(), /pnpm install --frozen-lockfile/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lehnt ungültigen DASHBOARD_PORT ab', async () => {
    const { out, deps } = harness({ env: { DASHBOARD_PORT: '22' } });
    assert.equal(await main([], deps), EXIT_ERROR);
    assert.match(out.fail.join(), /DASHBOARD_PORT/);
  });

  it('baut und startet den fertigen Build mit Branch-Warnung', async () => {
    const { out, deps } = harness({ branch: () => 'feat/x' });
    assert.equal(await main([], deps), 0);
    assert.match(out.log.join(), /WARNUNG/);
    assert.deepEqual(out.commands, [
      ['pnpm', 'exec', 'turbo', 'run', 'build', '--filter=@cc-setup/agent-dashboard'],
      ['node', 'dist/server/main.js'],
    ]);
  });

  it('startet nicht, wenn der Build fehlschlägt', async () => {
    const { out, deps } = harness({ runCommand: () => ({ status: 1 }) });
    assert.equal(await main([], deps), EXIT_ERROR);
    assert.match(out.fail.join(), /Build/);
  });
});

describe('--stop', () => {
  const ssLine = 'LISTEN 0 511 127.0.0.1:4317 0.0.0.0:* users:(("MainThread",pid=4242,fd=21))';

  it('liest die PID aus der ss-Ausgabe', () => {
    assert.equal(parseListenerPid(ssLine), 4242);
    assert.equal(parseListenerPid(''), null);
  });

  /** Probe, die nach dem Beenden "down" meldet. */
  function stopHarness({ states, pid = 4242, ours = true }) {
    const killed = [];
    const { out, deps } = harness({
      probe: () => Promise.resolve(states.length > 1 ? states.shift() : states[0]),
      findPid: () => pid,
      isOurs: () => ours,
      kill: (p) => killed.push(p),
      sleep: () => Promise.resolve(),
    });
    return { out, deps, killed };
  }

  it('beendet den eigenen Dienst und wartet, bis der Port frei ist', async () => {
    const { out, deps, killed } = stopHarness({ states: ['ours', 'ours', 'down'] });
    assert.equal(await main(['--stop'], deps), EXIT_STOPPED);
    assert.deepEqual(killed, [4242]);
    assert.match(out.log.join(), /beendet/);
  });

  it('meldet Exit-Code 2, wenn nichts läuft, und beendet nichts', async () => {
    const { out, deps, killed } = stopHarness({ states: ['down'] });
    assert.equal(await main(['--stop'], deps), EXIT_NOT_RUNNING);
    assert.deepEqual(killed, []);
    assert.match(out.log.join(), /läuft nicht/);
  });

  it('beendet kein fremdes Programm auf dem Port', async () => {
    for (const states of [['foreign'], ['ours']]) {
      const { out, deps, killed } = stopHarness({ states, ours: false });
      assert.equal(await main(['--stop'], deps), EXIT_ERROR);
      assert.deepEqual(killed, []);
      assert.match(out.fail.join(), /nichts beendet/);
    }
  });

  it('nennt im Fehlerfall den Grund (Probe-Ergebnis, PID)', async () => {
    const { out, deps } = stopHarness({ states: ['foreign'], pid: null });
    assert.equal(await main(['--stop'], deps), EXIT_ERROR);
    assert.match(out.fail.join(), /Probe: foreign/);
  });

  it('meldet einen Fehler, wenn der Dienst nicht reagiert', async () => {
    const { out, deps } = stopHarness({ states: ['ours'] });
    assert.equal(await stopDashboard(repoRoot, 4317, 1, deps), EXIT_ERROR);
    assert.match(out.fail.join(), /reagiert nicht/);
  });
});

describe('findServicePidInProc (Ersatz, wenn ss keine PID liefert)', () => {
  const appDir = '/repo/apps/agent-dashboard';
  // Port 4317 = 0x10DD; Zustand 0A = LISTEN; Inode 555.
  const tcp = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:10DD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 555 1 x',
    '   1: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 777 1 x',
  ].join('\n');

  /** Fake-/proc: pid -> { cmd, cwd, fds }. */
  function fakeProc(procs, tcp6 = '') {
    return {
      readFile: (file) => {
        if (file === '/proc/net/tcp') return tcp;
        if (file === '/proc/net/tcp6') return tcp6;
        const m = /^\/proc\/(\d+)\/cmdline$/.exec(file);
        if (m && procs[m[1]]) return procs[m[1]].cmd;
        throw new Error('ENOENT');
      },
      listDir: (dir) => {
        if (dir === '/proc') return [...Object.keys(procs), 'net', 'self'];
        const m = /^\/proc\/(\d+)\/fd$/.exec(dir);
        if (m && procs[m[1]]) return procs[m[1]].fds.map((_, i) => String(i));
        throw new Error('ENOENT');
      },
      readLink: (file) => {
        const m = /^\/proc\/(\d+)\/(cwd|fd\/(\d+))$/.exec(file);
        if (!m || !procs[m[1]]) throw new Error('ENOENT');
        return m[3] === undefined ? procs[m[1]].cwd : procs[m[1]].fds[Number(m[3])];
      },
    };
  }
  const ours = { cmd: 'node\0dist/server/main.js\0', cwd: appDir, fds: ['socket:[555]'] };

  it('findet den Dienst dieses Repos ueber Port-Socket, Startdatei und Arbeitsverzeichnis', () => {
    assert.equal(findServicePidInProc(4317, appDir, fakeProc({ 11: ours })), 11);
  });

  it('findet den Socket auch ueber tcp6', () => {
    const io = fakeProc(
      { 11: ours },
      tcp.replace('0100007F:10DD', '00000000000000000000000001000000:10DD'),
    );
    assert.equal(findServicePidInProc(4317, appDir, io), 11);
  });

  it('ignoriert fremde Prozesse: anderes Verzeichnis, andere Startdatei, anderer Socket', () => {
    const procs = {
      11: { ...ours, cwd: '/other/apps/agent-dashboard' },
      12: { ...ours, cmd: 'node\0server.js\0' },
      13: { ...ours, fds: ['socket:[777]'] },
    };
    assert.equal(findServicePidInProc(4317, appDir, fakeProc(procs)), null);
  });

  it('liefert null, wenn nichts auf dem Port lauscht oder /proc nicht lesbar ist', () => {
    assert.equal(findServicePidInProc(5000, appDir, fakeProc({ 11: ours })), null);
    const broken = {
      ...fakeProc({}),
      readFile: () => {
        throw new Error('EACCES');
      },
    };
    assert.equal(findServicePidInProc(4317, appDir, broken), null);
  });
});

describe('scripts/agent-dashboard.cmd', () => {
  const cmd = read('scripts', 'agent-dashboard.cmd');

  it('öffnet Edge nur mit --app und 127.0.0.1 auf dem Standardport', () => {
    const edge = cmd.split(/\r?\n/).filter((line) => /msedge/i.test(line));
    assert.deepEqual(edge, ['start "" msedge --app=http://127.0.0.1:%PORT%/']);
    assert.match(cmd, new RegExp(`set "PORT=${String(DEFAULT_PORT)}"`));
  });

  it('enthält keine gefährlichen oder unerwünschten Befehle', () => {
    const forbidden = [
      /(?<!wsl\.)localhost/i,
      /disable-web-security/i,
      /remote-debugging/i,
      /netsh/i,
      /firewall/i,
      /wslconfig/i,
      /\breg\s+add/i,
      /schtasks/i,
      /\\Startup\b/i,
      /pnpm\s+install/i,
      /runas|--user\s+root/i,
      /\/home\//,
      /\/mnt\/c\/Users/i,
    ];
    for (const pattern of forbidden) assert.doesNotMatch(cmd, pattern);
  });

  it('leitet den Repo-Pfad aus %~dp0 ab und wandelt ihn mit wslpath um', () => {
    assert.match(cmd, /wslpath -u "%~dp0\."/);
  });

  it('quotet Pfade nie mit abschließendem Backslash vor dem Anführungszeichen', () => {
    assert.doesNotMatch(cmd, /%~dp0"/);
    const wslCalls = cmd.split(/\r?\n/).filter((l) => l.includes('%WSL%'));
    for (const line of wslCalls) assert.doesNotMatch(line, /\\"/);
  });

  it('übergibt die Distribution aus beiden UNC-Formen und nutzt absolute Systempfade', () => {
    assert.match(cmd, /wsl\$/);
    assert.match(cmd, /wsl\.localhost/);
    const calls = cmd.split(/\r?\n/).filter((l) => /wsl\.exe|%WSL%|%TIMEOUT%/.test(l));
    for (const line of calls.filter((l) => /-e /.test(l))) assert.match(line, /-d %DISTRO%/);
    assert.match(cmd, /set "WSL=%SystemRoot%\\System32\\wsl\.exe"/);
    assert.match(cmd, /set "TIMEOUT=%SystemRoot%\\System32\\timeout\.exe"/);
    assert.match(cmd, /^pushd "%SystemRoot%"/m);
  });

  it('hält das Dienst-Fenster bei einem Fehler offen', () => {
    assert.match(cmd, /:service[\s\S]*if errorlevel 1[\s\S]*pause/);
  });

  it('nutzt CRLF-Zeilenenden über .gitattributes', () => {
    assert.match(read('.gitattributes'), /^\*\.cmd text eol=crlf$/m);
  });

  it('S6: quotet den wslpath-Aufruf so, dass & und ) im Pfad nicht stören', () => {
    assert.match(cmd, /`\^""%WSL%" -d %DISTRO% -e wslpath -u "%~dp0\."\^"`/);
  });

  it('S7: prüft den Distributionsnamen ohne Shell-Auswertung und ohne set DISTRO', () => {
    assert.doesNotMatch(cmd, /set DISTRO\b/);
    assert.match(cmd, /for \/f "delims=[^"]*" %%X in \("x%DISTRO%"\) do goto nowsl/);
  });

  it('versteckter Modus: kein VBScript, kein Dienst-Fenster, Fehler als Dialog mit Logdatei', () => {
    assert.doesNotMatch(cmd, /wscript\.exe|cscript|\.vbs/i);
    const hidden = cmd.slice(cmd.indexOf(':hidden'), cmd.indexOf(':open'));
    assert.doesNotMatch(hidden, /\bpause\b|timeout/i);
    assert.match(hidden, /start "" \/b "%WSL%"/);
    assert.match(hidden, /DASHBOARD-SERVICE-ENDED/);
    assert.match(hidden, /MessageBox/);
    assert.match(cmd, /set "LOG=%LOGDIR%\\dashboard\.log"/);
  });

  it('S1: zeigt die Branch-Warnung aus dem Log vor dem Öffnen von Edge als Dialog', () => {
    const ready = cmd.slice(cmd.indexOf(':hready'), cmd.indexOf(':hfailed'));
    assert.match(ready, /findstr\.exe" \/c:"WARNUNG:" "%LOG%"[^\n]*\|\| goto open/);
    assert.match(ready, /set "CCFILTER=WARNUNG:"[\s\S]*call :showdialog[\s\S]*goto open/);
    assert.match(cmd, /&& goto hready/);
    assert.doesNotMatch(ready, /exit \/b/);
    assert.match(cmd, /:showdialog[\s\S]*\$env:CCFILTER[\s\S]*MessageBox/);
  });

  it('S2: lehnt ein Semikolon im Distributionsnamen vor der for-/f-Prüfung ab', () => {
    const semicolon = cmd.indexOf('if not "%DISTRO:;=%"=="%DISTRO%" goto nowsl');
    assert.ok(semicolon > 0);
    assert.ok(semicolon < cmd.indexOf('for /f "delims=xabc'));
  });

  it('R1: Start-Sperre per mkdir, Log wird nur mit Sperre gekürzt, Sperre wird freigegeben', () => {
    const start = cmd.slice(cmd.indexOf(':hstart'), cmd.indexOf(':hwait'));
    assert.match(start, /mkdir "%LOCK%" 2>nul \|\| goto hwait\r?\ntype nul > "%LOG%"/);
    const wait = cmd.slice(cmd.indexOf(':hwait'), cmd.indexOf(':hready'));
    assert.doesNotMatch(wait, /"%LOG%"/);
    assert.match(wait, /&& goto open[\s\S]*rmdir "%LOCK%"[\s\S]*goto hstart/);
    assert.match(cmd, /:open\r?\nrmdir "%LOCK%"/);
    assert.match(cmd, /:hfailed\r?\nrmdir "%LOCK%"/);
  });

  it('--stop ruft nur dashboard-wsl.sh --stop auf', () => {
    assert.match(cmd, /dashboard-wsl\.sh" --stop/);
    assert.doesNotMatch(cmd, /taskkill|pkill|wsl(\.exe)?"? --shutdown/i);
  });
});

describe('scripts/install-dashboard-shortcuts.ps1', () => {
  const ps1 = read('scripts', 'install-dashboard-shortcuts.ps1');

  it('leitet den Repo-Pfad aus dem eigenen Ort ab und enthält keinen persönlichen Pfad', () => {
    assert.match(ps1, /\$PSScriptRoot/);
    assert.doesNotMatch(ps1, /C:\\Users|\/home\/|\/mnt\/|schlu/i);
  });

  it('legt genau zwei eigene Verknüpfungen ohne Konsolenfenster an', () => {
    assert.match(ps1, /--headless/);
    assert.match(ps1, /New-DashboardShortcut 'Claude Agents' '--hidden'/);
    assert.match(ps1, /New-DashboardShortcut 'Claude Agents beenden' '--hidden --stop'/);
    assert.match(ps1, /New-DashboardShortcut 'Agenten-Lobby' '--hidden --lobby'/);
    assert.equal(ps1.match(/New-DashboardShortcut '/g)?.length, 3);
    assert.match(ps1, /New-DashboardShortcut 'Agenten-Lobby'[^\r\n]*\$lobbyIcon/);
    assert.match(ps1, /agent-lobby\.ico/);
  });

  it('braucht weder Admin-Rechte noch Autostart, Firewall oder VBScript', () => {
    const forbidden = [
      /RunAs|-Verb/i,
      /schtasks|\\Startup\b|CurrentVersion\\Run/i,
      /netsh|firewall/i,
    ];
    for (const pattern of forbidden) assert.doesNotMatch(ps1, pattern);
    assert.doesNotMatch(ps1, /wscript\.exe|cscript|\.vbs/i);
  });

  it('bricht ab, wenn die Datei nicht im WSL-Repo liegt', () => {
    assert.match(ps1, /wsl\\\$\|wsl\\\.localhost/);
    assert.match(ps1, /throw "Diese Datei muss im WSL-Repo liegen/);
  });

  it('S3: bricht bei % oder " in den Pfaden von Starter und Launcher mit deutscher Meldung ab', () => {
    assert.match(ps1, /foreach \(\$value in @\(\$launcher, \$starter\)\)/);
    assert.match(ps1, /-match '\[%"\]'\) \{ throw "Der Pfad enthaelt ein Prozentzeichen/);
    assert.ok(ps1.indexOf("-match '[%\"]'") < ps1.indexOf('Set-Content -LiteralPath $starter'));
  });

  it('Icon: gültige .ico-Datei mit mehreren Größen', () => {
    const ico = readFileSync(path.join(repoRoot, 'scripts', 'assets', 'claude-agents.ico'));
    assert.equal(ico.readUInt16LE(0), 0);
    assert.equal(ico.readUInt16LE(2), 1);
    assert.ok(ico.readUInt16LE(4) >= 3);
    const offset = ico.readUInt32LE(6 + 12);
    assert.deepEqual([...ico.subarray(offset, offset + 4)], [0x89, 0x50, 0x4e, 0x47]);
  });
});

describe('scripts/dashboard-wsl.sh', () => {
  const sh = read('scripts', 'dashboard-wsl.sh');

  it('lädt nvm explizit statt .bashrc und startet kein vite dev/preview', () => {
    assert.match(sh, /nvm\.sh/);
    assert.doesNotMatch(sh, /bashrc|vite (dev|preview)|\/home\//);
  });

  it('installiert pnpm nie selbst und setzt DASHBOARD_PORT zurück', () => {
    assert.doesNotMatch(sh, /corepack enable pnpm >|curl|wget|npm (i|install)/);
    assert.match(sh, /^unset DASHBOARD_PORT$/m);
  });
});

/** Findet ein Programm im PATH oder gibt null zurück. */
function which(name) {
  const r = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

const skipReason =
  process.platform === 'win32'
    ? 'bash ist auf Windows-Runnern nicht verfügbar'
    : process.getuid?.() === 0
      ? 'das Skript lehnt root bewusst ab'
      : !which('bash') || !which('id') || !which('dirname')
        ? 'bash/id/dirname nicht gefunden'
        : false;

describe('scripts/dashboard-wsl.sh Verhalten', { skip: skipReason }, () => {
  const script = path.join(repoRoot, 'scripts', 'dashboard-wsl.sh');

  /** Baut ein HOME (optional mit nvm.sh, das Stubs für node/pnpm in den PATH legt). */
  function setup({ nvmNode, nvmPnpm }) {
    const home = mkdtempSync(path.join(tmpdir(), 'dashboard-home-'));
    const bin = path.join(home, 'bin');
    const stubs = path.join(home, 'stubs');
    mkdirSync(bin);
    mkdirSync(stubs);
    for (const tool of ['id', 'dirname']) symlinkSync(which(tool), path.join(bin, tool));
    const stub = (name, body) => {
      writeFileSync(path.join(stubs, name), `#!/bin/sh\n${body}\n`);
      chmodSync(path.join(stubs, name), 0o755);
    };
    if (nvmNode) stub('node', 'echo "NODE-STUB $*"');
    if (nvmPnpm) stub('pnpm', 'exit 0');
    mkdirSync(path.join(home, '.nvm'));
    writeFileSync(path.join(home, '.nvm', 'nvm.sh'), `PATH="${stubs}:$PATH"\n`);
    return { home, bin };
  }

  function run(env, args = []) {
    return spawnSync(which('bash'), [script, ...args], { env, encoding: 'utf8' });
  }

  it('findet node und pnpm über nvm.sh und startet dashboard.mjs', () => {
    const { home, bin } = setup({ nvmNode: true, nvmPnpm: true });
    try {
      const r = run({ HOME: home, PATH: bin }, ['--probe']);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /NODE-STUB scripts\/dashboard\.mjs --probe/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('markiert das Ende des Dienstes nur beim Dienst-Start, nicht bei --probe', () => {
    const { home, bin } = setup({ nvmNode: true, nvmPnpm: true });
    try {
      const service = run({ HOME: home, PATH: bin });
      assert.match(service.stdout, /DASHBOARD-SERVICE-ENDED \(Exit-Code 0\)/);
      const probe = run({ HOME: home, PATH: bin }, ['--probe']);
      assert.doesNotMatch(probe.stdout, /DASHBOARD-SERVICE-ENDED/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('meldet fehlendes pnpm mit Befehl und installiert nichts', () => {
    const { home, bin } = setup({ nvmNode: true, nvmPnpm: false });
    try {
      const r = run({ HOME: home, PATH: bin });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /corepack enable pnpm/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('meldet fehlendes node', () => {
    const { home, bin } = setup({ nvmNode: false, nvmPnpm: false });
    try {
      const r = run({ HOME: home, PATH: bin });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Node\.js wurde in WSL nicht gefunden/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('scripts/dashboard-wsl.sh Log-Begrenzung (R2)', () => {
  const runService = (limit) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-wsl-'));
    try {
      mkdirSync(path.join(dir, 'scripts'));
      writeFileSync(
        path.join(dir, 'scripts', 'dashboard-wsl.sh'),
        readFileSync(path.join(repoRoot, 'scripts', 'dashboard-wsl.sh')),
      );
      writeFileSync(
        path.join(dir, 'scripts', 'dashboard.mjs'),
        "for (let i = 0; i < 200; i++) console.log('x'.repeat(99));\nprocess.exitCode = 3;\n",
      );
      return spawnSync('bash', [path.join(dir, 'scripts', 'dashboard-wsl.sh')], {
        encoding: 'utf8',
        env: { ...process.env, DASHBOARD_LOG_LIMIT: String(limit) },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const canRun = process.platform !== 'win32' && process.getuid?.() !== 0;

  it('kürzt lange Ausgaben, behält das Ende-Signal und den Exit-Code', { skip: !canRun }, () => {
    const result = runService(1000);
    assert.equal(result.status, 3);
    assert.ok(result.stdout.length < 1300, `Ausgabe zu lang: ${String(result.stdout.length)}`);
    assert.match(result.stdout, /\[Log gekuerzt/);
    assert.match(result.stdout, /DASHBOARD-SERVICE-ENDED \(Exit-Code 3\)\n$/);
  });

  it('lässt kurze Ausgaben unverändert', { skip: !canRun }, () => {
    const result = runService(1000000);
    assert.doesNotMatch(result.stdout, /Log gekuerzt/);
    assert.equal(result.stdout.split('\n').filter((l) => l.startsWith('xxx')).length, 200);
  });
});
