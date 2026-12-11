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
  main,
  parsePort,
  probeDashboard,
  readSnapshotVersion,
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

  it('liest die Snapshot-Version aus packages/shared', () => {
    assert.equal(readSnapshotVersion(repoRoot), 1);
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
