import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, parseChecksum } from './lobby-install.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE_CONTENT = 'fake-exe-bytes';
const goodRun = {
  databaseId: 4711,
  headSha: 'abc123',
  headBranch: 'main',
  event: 'push',
  conclusion: 'success',
};
const sha = (text) => createHash('sha256').update(text).digest('hex');

let target;
beforeEach(() => {
  target = mkdtempSync(path.join(tmpdir(), 'lobby target with space '));
});
afterEach(() => rmSync(target, { recursive: true, force: true }));

/** Attrappe für gh; `o` überschreibt einzelne Antworten. */
function fakeGh(o = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const [a, b] = args;
    if (a === 'repo' && b === 'view') {
      return o.repo ?? { status: 0, stdout: '{"nameWithOwner":"marc/cc-setup"}' };
    }
    if (a === 'run' && b === 'list') {
      return o.list ?? { status: 0, stdout: JSON.stringify([goodRun]) };
    }
    if (a === 'run' && b === 'view') {
      return o.view ?? { status: 0, stdout: JSON.stringify(goodRun) };
    }
    if (a === 'run' && b === 'download') {
      if (o.download) return o.download;
      const dir = args[args.indexOf('-D') + 1];
      const hash = o.hash ?? sha(EXE_CONTENT);
      writeFileSync(path.join(dir, 'agent-lobby.exe'), EXE_CONTENT);
      writeFileSync(path.join(dir, 'agent-lobby.exe.sha256'), `${hash}  agent-lobby.exe\n`);
      writeFileSync(path.join(dir, 'evil.dll'), 'x');
      return { status: 0, stdout: '' };
    }
    return { status: 1, stdout: '' };
  };
  return { gh, calls };
}

function run(o) {
  const { gh, calls } = fakeGh(o);
  const out = { log: [], fail: [] };
  const code = main({
    gh,
    targetDir: target,
    log: (m) => out.log.push(m),
    fail: (m) => out.fail.push(m),
  });
  return { code, calls, ...out };
}

describe('scripts/lobby-install.mjs', () => {
  it('installiert nur agent-lobby.exe und schreibt version.txt (Pfad mit Leerzeichen)', () => {
    const r = run();
    assert.equal(r.code, 0);
    assert.deepEqual(readdirSync(target).sort(), ['agent-lobby.exe', 'version.txt']);
    assert.equal(readFileSync(path.join(target, 'agent-lobby.exe'), 'utf8'), EXE_CONTENT);
    assert.equal(
      readFileSync(path.join(target, 'version.txt'), 'utf8'),
      'run=4711\ncommit=abc123\n',
    );
  });

  it('wählt den Lauf per gh run list im Repo aus gh repo view und prüft ihn mit gh run view', () => {
    const { calls } = run();
    const list = calls.find((c) => c[1] === 'list');
    assert.deepEqual(list.slice(0, 12), [
      'run',
      'list',
      '-R',
      'marc/cc-setup',
      '--workflow',
      'ci.yml',
      '--branch',
      'main',
      '--event',
      'push',
      '--status',
      'success',
    ]);
    assert.ok(calls.some((c) => c[1] === 'view' && c[2] === '4711' && c.includes('marc/cc-setup')));
    const dl = calls.find((c) => c[1] === 'download');
    assert.deepEqual(dl.slice(0, 7), [
      'run',
      'download',
      '4711',
      '-R',
      'marc/cc-setup',
      '-n',
      'agent-lobby',
    ]);
  });

  it('bricht bei falscher Prüfsumme ab und installiert nichts', () => {
    const r = run({ hash: 'a'.repeat(64) });
    assert.equal(r.code, 1);
    assert.match(r.fail.join('\n'), /Prüfsumme/);
    assert.equal(existsSync(path.join(target, 'agent-lobby.exe')), false);
  });

  it('bricht bei fehlendem Artefakt ab', () => {
    const r = run({ download: { status: 1, stdout: '' } });
    assert.equal(r.code, 1);
    assert.match(r.fail.join('\n'), /Artefakt/);
    assert.deepEqual(readdirSync(target), []);
  });

  it('bricht ohne erfolgreichen Lauf ab', () => {
    const r = run({ list: { status: 0, stdout: '[]' } });
    assert.equal(r.code, 1);
    assert.match(r.fail.join('\n'), /keinen erfolgreichen CI-Lauf/);
  });

  for (const [name, patch] of [
    ['PR-Lauf', { event: 'pull_request' }],
    ['fehlgeschlagener Lauf', { conclusion: 'failure' }],
    ['anderer Branch', { headBranch: 'feat/x' }],
  ]) {
    it(`lehnt ${name} ab, auch wenn gh run list ihn liefert`, () => {
      const r = run({ list: { status: 0, stdout: JSON.stringify([{ ...goodRun, ...patch }]) } });
      assert.equal(r.code, 1);
      assert.match(r.fail.join('\n'), /kein erfolgreicher Lauf auf main/);
      assert.equal(
        r.calls.some((c) => c[1] === 'download'),
        false,
      );
    });

    it(`lehnt ${name} bei der erneuten Prüfung mit gh run view ab`, () => {
      const r = run({ view: { status: 0, stdout: JSON.stringify({ ...goodRun, ...patch }) } });
      assert.equal(r.code, 1);
      assert.equal(
        r.calls.some((c) => c[1] === 'download'),
        false,
      );
    });
  }

  it('meldet verständlich, wenn gh nicht angemeldet ist', () => {
    const r = run({ repo: { status: 1, stdout: '' } });
    assert.equal(r.code, 1);
    assert.match(r.fail.join('\n'), /angemeldet/);
  });

  it('parseChecksum liest sha256sum-Zeilen und lehnt Unsinn ab', () => {
    assert.equal(parseChecksum(`${'AB'.repeat(32)} *agent-lobby.exe\n`), 'ab'.repeat(32));
    assert.equal(parseChecksum('nichts'), null);
    assert.equal(parseChecksum(`${'a'.repeat(64)}  other.exe\n`), null);
  });
});

describe('agent-dashboard.cmd --lobby (Bedrohungsmodell E-6, S-3)', () => {
  const cmd = readFileSync(path.join(repoRoot, 'scripts', 'agent-dashboard.cmd'), 'utf8');

  it('startet nur den gequoteten festen Pfad aus %LOCALAPPDATA%, nie über PATH', () => {
    assert.match(cmd, /set "LOBBYEXE=%LOCALAPPDATA%\\ClaudeAgents\\lobby\\agent-lobby\.exe"/);
    const starts = cmd.split(/\r?\n/).filter((l) => /^start "" "%LOBBYEXE%"/i.test(l));
    assert.deepEqual(starts, ['start "" "%LOBBYEXE%"']);
    assert.doesNotMatch(cmd, /^start "" "?agent-lobby/im);
  });

  it('weist ohne installierte Datei auf pnpm lobby:install hin und lädt nichts', () => {
    assert.match(cmd, /if defined LOBBY .*if not exist "%LOBBYEXE%" goto nolobby/);
    assert.match(cmd, /:nolobby\r?\nset "MSG=.*pnpm lobby:install/);
    assert.doesNotMatch(cmd, /\bgh\b|curl|Invoke-WebRequest/);
  });

  it('startet die Lobby erst nach erfolgreicher Prüfung des Dienstes (:open) und nur einmal', () => {
    assert.match(
      cmd,
      /:open\r?\nrmdir "%LOCK%" 2>nul\r?\nif defined LOBBY goto openlobby\r?\nstart "" msedge/,
    );
    assert.match(
      cmd,
      /:openlobby[\s\S]*tasklist\.exe[\s\S]*agent-lobby\.exe[\s\S]*&& exit \/b 0\r?\nstart/,
    );
  });
});
