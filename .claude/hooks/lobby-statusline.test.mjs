import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./lobby-statusline.mjs', import.meta.url));
const SETTINGS = fileURLToPath(new URL('../settings.json', import.meta.url));
// POSIX-Dateirechte und Symlinks gibt es unter Windows nicht; das Skript läuft nur in WSL/Linux.
const posixOnly = { skip: process.platform === 'win32' ? 'POSIX-only' : false };
const USAGE_FILE = 'usage-5h.json';

let home;
let env;
let lobbyDir;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-statusline-'));
  env = { HOME: home, PATH: process.env.PATH };
  lobbyDir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const nowSec = () => Math.floor(Date.now() / 1000);

function status(percent, resetsAt, extra = {}) {
  return {
    ...extra,
    rate_limits: { five_hour: { used_percentage: percent, resets_at: resetsAt } },
  };
}

function run(input, extraEnv = env) {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  return spawnSync(process.execPath, [SCRIPT], { input: stdin, env: extraEnv, encoding: 'utf8' });
}

const usagePath = () => path.join(lobbyDir, USAGE_FILE);
const files = () => (existsSync(lobbyDir) ? readdirSync(lobbyDir).sort() : []);

describe('Ausgabe und Exit-Code', () => {
  it('gültiger Wert: genau eine Zeile "5h 23 %", Exit 0', () => {
    const result = run(status(23, nowSec() + 3600));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '5h 23 %\n');
    assert.equal(result.stderr, '');
  });

  it('Prozent wird mit Math.round gerundet', () => {
    assert.equal(run(status(22.5, nowSec() + 3600)).stdout, '5h 23 %\n');
    assert.equal(run(status(22.4, nowSec() + 3600)).stdout, '5h 22 %\n');
  });

  const invalid = {
    'kein rate_limits': {},
    'kein five_hour': { rate_limits: {} },
    'Prozent 101': status(101, nowSec() + 3600),
    'Prozent -1': status(-1, nowSec() + 3600),
    'Prozent als String': status('23', nowSec() + 3600),
    'Prozent null (NaN in JS)': status(null, nowSec() + 3600),
    'resets_at vergangen': status(23, nowSec() - 10),
    'resets_at zu weit vorne': status(23, nowSec() + 5 * 3600 + 120),
    'resets_at Kommazahl': status(23, nowSec() + 3600.5),
    'resets_at String': status(23, String(nowSec() + 3600)),
    'five_hour ist Array': { rate_limits: { five_hour: [] } },
  };
  for (const [name, input] of Object.entries(invalid)) {
    it(`${name}: "5h –", Exit 0, keine Datei`, () => {
      const result = run(input);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '5h –\n');
      assert.deepEqual(files(), []);
    });
  }

  it('kaputtes JSON und leeres stdin: "5h –", Exit 0, keine Datei', () => {
    for (const text of ['{kaputt', '']) {
      const result = run(text);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '5h –\n');
    }
    assert.deepEqual(files(), []);
  });

  it('Steuerzeichen und ANSI in anderen Feldern erscheinen nie in der Ausgabe', () => {
    const evil = '\u001b[31mROT\u001b]0;titel\u0007\nzweite zeile';
    const input = status(23, nowSec() + 3600, {
      model: { display_name: evil },
      cwd: evil,
      transcript_path: evil,
    });
    input.rate_limits.five_hour.label = evil;
    input.rate_limits.seven_day = { used_percentage: 50, label: evil };
    const result = run(input);
    assert.equal(result.stdout, '5h 23 %\n');
    // Auch in der Datei steht nichts davon.
    assert.equal(readFileSync(usagePath(), 'utf8').includes('ROT'), false);
  });
});

describe('Datei usage-5h.json', () => {
  it('schreibt genau {v, fiveHourPercent, resetsAt}', () => {
    const resetsAt = nowSec() + 3600;
    run(status(22.6, resetsAt, { session_id: 'geheim', cwd: '/geheim' }));
    assert.equal(
      readFileSync(usagePath(), 'utf8'),
      JSON.stringify({ v: 1, fiveHourPercent: 23, resetsAt }),
    );
    assert.deepEqual(files(), [USAGE_FILE]);
  });

  it('Ordner 0700, Datei 0600', posixOnly, () => {
    run(status(23, nowSec() + 3600));
    assert.equal(statSync(lobbyDir).mode & 0o777, 0o700);
    assert.equal(statSync(usagePath()).mode & 0o777, 0o600);
  });

  it('XDG_STATE_HOME (absolut) hat Vorrang vor HOME', () => {
    const xdg = path.join(home, 'xdg');
    run(status(23, nowSec() + 3600), { ...env, XDG_STATE_HOME: xdg });
    assert.equal(existsSync(path.join(xdg, 'cc-setup', 'lobby', USAGE_FILE)), true);
    assert.deepEqual(files(), []);
  });

  it('gleicher Wert zweimal: Ordner-mtime und Datei bleiben unverändert', posixOnly, async () => {
    const input = status(23, nowSec() + 3600);
    run(input);
    const before = [statSync(lobbyDir).mtimeMs, statSync(usagePath()).ino];
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = run(input);
    assert.equal(second.stdout, '5h 23 %\n');
    assert.deepEqual([statSync(lobbyDir).mtimeMs, statSync(usagePath()).ino], before);
    assert.deepEqual(files(), [USAGE_FILE]);
  });

  it('geänderter Wert ersetzt die Datei', () => {
    const resetsAt = nowSec() + 3600;
    run(status(23, resetsAt));
    run(status(24, resetsAt));
    assert.equal(JSON.parse(readFileSync(usagePath(), 'utf8')).fiveHourPercent, 24);
  });

  it('ungültiger Wert lässt vorhandene Datei unverändert', () => {
    run(status(23, nowSec() + 3600));
    const before = readFileSync(usagePath(), 'utf8');
    run(status(101, nowSec() + 3600));
    run('{kaputt');
    assert.equal(readFileSync(usagePath(), 'utf8'), before);
  });

  it('Symlink als usage-5h.json: Ziel bleibt unverändert', posixOnly, () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    const target = path.join(home, 'ziel.txt');
    writeFileSync(target, 'unberührt');
    symlinkSync(target, usagePath());
    const result = run(status(23, nowSec() + 3600));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '5h 23 %\n');
    assert.equal(readFileSync(target, 'utf8'), 'unberührt');
  });

  it('Reste mit .tmp- stören nicht und werden nicht angefasst', () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(lobbyDir, '.tmp-rest'), 'x');
    run(status(23, nowSec() + 3600));
    assert.deepEqual(files(), ['.tmp-rest', USAGE_FILE]);
  });
});

describe('Eingabegrenzen', () => {
  it('stdin über 64 KiB: keine Datei, "5h –", Exit 0', () => {
    const big = JSON.stringify(status(23, nowSec() + 3600, { pad: 'x'.repeat(70 * 1024) }));
    const result = run(big);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '5h –\n');
    assert.deepEqual(files(), []);
  });

  it('stdin bleibt offen: Ende nach etwa 1 s, Exit 0, keine Datei', async () => {
    const child = spawn(process.execPath, [SCRIPT], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    // Halbes JSON, stdin wird nie geschlossen.
    child.stdin.write('{"rate_limits":');
    const code = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(code, 0);
    assert.equal(stdout, '5h –\n');
    assert.deepEqual(files(), []);
  });
});

describe('Umgebung ohne gültigen Ordner', () => {
  it('HOME fehlt oder ist relativ: Ausgabe ja, keine Datei, Exit 0', () => {
    for (const bad of [{ PATH: process.env.PATH }, { PATH: process.env.PATH, HOME: 'relativ' }]) {
      const result = run(status(23, nowSec() + 3600), bad);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '5h 23 %\n');
    }
    assert.deepEqual(files(), []);
  });

  it('Ordner nicht beschreibbar: Ausgabe unverändert, Exit 0', posixOnly, () => {
    if (process.getuid?.() === 0) return;
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    chmodSync(lobbyDir, 0o500);
    try {
      const result = run(status(23, nowSec() + 3600));
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '5h 23 %\n');
      assert.equal(result.stderr, '');
    } finally {
      chmodSync(lobbyDir, 0o700);
    }
  });
});

describe('Registrierung in settings.json', () => {
  it('statusLine ruft das Skript über $CLAUDE_PROJECT_DIR auf, ohne refreshInterval', () => {
    const { statusLine } = JSON.parse(readFileSync(SETTINGS, 'utf8'));
    assert.deepEqual(statusLine, {
      type: 'command',
      command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/lobby-statusline.mjs"',
    });
  });
});
