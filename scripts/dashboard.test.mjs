import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
      /localhost/i,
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
    assert.match(cmd, /wslpath -u "%~dp0"/);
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
});
