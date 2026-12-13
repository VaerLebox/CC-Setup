import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { processEvent, resolveLobbyDir } from './lobby-event.mjs';

const HOOK = fileURLToPath(new URL('./lobby-event.mjs', import.meta.url));
const SETTINGS = fileURLToPath(new URL('../settings.json', import.meta.url));
// POSIX-Dateirechte und Symlinks gibt es unter Windows nicht; der Hook läuft nur in WSL/Linux.
const posixOnly = { skip: process.platform === 'win32' ? 'POSIX-only' : false };

const SESSION = 'sess-1234';
const AGENT = 'a1b2c3d4';
const ALL_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'Interrupt',
];

let home;
let env;
let lobbyDir;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-hook-'));
  env = { HOME: home, PATH: process.env.PATH };
  lobbyDir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function run(input, extraEnv = env) {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  return spawnSync(process.execPath, [HOOK], { input: stdin, env: extraEnv, encoding: 'utf8' });
}

const files = () => (existsSync(lobbyDir) ? readdirSync(lobbyDir).sort() : []);
const readRecord = (name) => JSON.parse(readFileSync(path.join(lobbyDir, name), 'utf8'));

function sample(event, extra = {}) {
  return {
    session_id: SESSION,
    hook_event_name: event,
    cwd: '/x',
    transcript_path: '/t',
    ...extra,
  };
}

describe('Ausgabe und Exit-Code (T-1)', () => {
  for (const event of ALL_EVENTS) {
    it(`${event}: Exit 0, leeres stdout und stderr`, () => {
      const extra = {
        notification_type: 'permission_prompt',
        error: 'rate_limit',
        tool_name: 'Bash',
      };
      const result = run(sample(event, extra));
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, '');
    });
  }

  it('PermissionRequest erzeugt keine Ausgabe, die als Freigabe gilt', () => {
    const result = run(
      sample('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }),
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    assert.equal(readRecord(`session-${SESSION}.json`).event, 'PermissionRequest');
  });

  const failures = {
    'kaputtes JSON': '{nope',
    'leere Eingabe': '',
    'kein Objekt': '[1,2]',
    'zu groß': JSON.stringify(sample('PreToolUse', { tool_input: { x: 'a'.repeat(70 * 1024) } })),
    'fehlende sessionId': JSON.stringify({ hook_event_name: 'Stop' }),
  };
  for (const [name, input] of Object.entries(failures)) {
    it(`Fehlerfall ${name}: Exit 0, keine Ausgabe, keine Datei`, () => {
      const result = run(input);
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, '');
      assert.deepEqual(files(), []);
    });
  }

  it('Schreibfehler (Zielordner ist eine Datei): Exit 0, keine Ausgabe', () => {
    mkdirSync(path.join(home, '.local', 'state', 'cc-setup'), { recursive: true });
    writeFileSync(lobbyDir, 'x');
    const result = run(sample('Stop'));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  it('ohne HOME passiert nichts', () => {
    const result = run(sample('Stop'), { PATH: process.env.PATH });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(existsSync(path.join(home, '.local')), false);
  });

  it('settings.json: guard.mjs und format.mjs bleiben unverändert', () => {
    const hooks = JSON.parse(readFileSync(SETTINGS, 'utf8')).hooks;
    assert.deepEqual(hooks.PreToolUse[0], {
      matcher: 'Bash|Edit|Write|MultiEdit|NotebookEdit',
      hooks: [
        {
          type: 'command',
          command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/guard.mjs"',
          timeout: 15,
        },
      ],
    });
    assert.deepEqual(hooks.PostToolUse[0], {
      matcher: 'Edit|Write|MultiEdit',
      hooks: [
        {
          type: 'command',
          command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/format.mjs"',
          timeout: 30,
        },
      ],
    });
  });
});

describe('Registrierung in settings.json', () => {
  const COMMAND = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/lobby-event.mjs"';
  const hooks = JSON.parse(readFileSync(SETTINGS, 'utf8')).hooks;
  const entryFor = (event) =>
    hooks[event].flatMap((e) => e.hooks).find((h) => h.command === COMMAND);

  for (const event of ALL_EVENTS.filter((e) => e !== 'Interrupt')) {
    it(`${event}: asynchroner Command-Hook`, () => {
      assert.deepEqual(entryFor(event), { type: 'command', command: COMMAND, async: true });
    });
  }

  it('Interrupt: synchron mit timeout 5', () => {
    assert.deepEqual(entryFor('Interrupt'), { type: 'command', command: COMMAND, timeout: 5 });
  });
});

describe('Inhalt der Datei', () => {
  it('Sitzungsereignis: nur erlaubte Felder, Dateiname session-<id>.json', () => {
    run(sample('UserPromptSubmit', { prompt: 'x' }));
    assert.deepEqual(files(), [`session-${SESSION}.json`]);
    const record = readRecord(`session-${SESSION}.json`);
    assert.deepEqual(Object.keys(record).sort(), ['event', 'sessionId', 'ts', 'v']);
    assert.equal(record.v, 1);
    assert.equal(record.event, 'UserPromptSubmit');
    assert.equal(new Date(record.ts).toISOString(), record.ts);
  });

  it('Subagent: Datei agent-<id>.json mit agentId und agentType', () => {
    run(sample('PreToolUse', { agent_id: AGENT, agent_type: 'plugin:backend', tool_name: 'Read' }));
    assert.deepEqual(files(), [`agent-${AGENT}.json`]);
    const record = readRecord(`agent-${AGENT}.json`);
    assert.equal(record.agentId, AGENT);
    assert.equal(record.agentType, 'plugin:backend');
    assert.equal(record.tool, 'Read');
  });

  it('reservierter Name moderator und ungültiger agent_type werden weggelassen', () => {
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'moderator' }));
    assert.equal(readRecord(`agent-${AGENT}.json`).agentType, undefined);
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'böse name!' }));
    assert.equal(readRecord(`agent-${AGENT}.json`).agentType, undefined);
  });

  it('ungültige sessionId oder agentId: Ereignis wird verworfen', () => {
    run({ ...sample('Stop'), session_id: '../etc' });
    run(sample('Stop', { agent_id: '../x' }));
    assert.deepEqual(files(), []);
  });

  it('Werkzeugnamen: mcp__* wird mcp, Unbekanntes other, MCP-Name erscheint nie', () => {
    run(sample('PreToolUse', { tool_name: 'mcp__n8n__secret_tool' }));
    const record = readRecord(`session-${SESSION}.json`);
    assert.equal(record.tool, 'mcp');
    assert.ok(!JSON.stringify(record).includes('secret_tool'));
    run(sample('PreToolUse', { tool_name: 'Völlig/Unbekannt' }));
    assert.equal(readRecord(`session-${SESSION}.json`).tool, 'other');
    run(sample('PreToolUse', {}));
    assert.equal(readRecord(`session-${SESSION}.json`).tool, 'other');
    run(sample('PreToolUse', { tool_name: 'AskUserQuestion' }));
    assert.equal(readRecord(`session-${SESSION}.json`).tool, 'AskUserQuestion');
  });

  it('commandKind: nur bei Bash/PowerShell, nur test oder other', () => {
    const kind = (tool, command) => {
      run(sample('PreToolUse', { tool_name: tool, tool_input: { command } }));
      return readRecord(`session-${SESSION}.json`).commandKind;
    };
    assert.equal(kind('Bash', 'pnpm test'), 'test');
    assert.equal(kind('Bash', 'pnpm verify'), 'test');
    assert.equal(kind('PowerShell', 'pnpm run test:hooks'), 'test');
    assert.equal(kind('Bash', 'npx vitest run'), 'test');
    assert.equal(kind('Bash', 'node --test x.mjs'), 'test');
    assert.equal(kind('Bash', 'ls -la'), 'other');
    assert.equal(kind('Bash', 'echo pnpm test'), 'other');
    run(sample('PreToolUse', { tool_name: 'Edit', tool_input: { command: 'pnpm test' } }));
    assert.equal(readRecord(`session-${SESSION}.json`).commandKind, undefined);
  });

  it('Notification: nur Werte aus der Liste, sonst keine Änderung', () => {
    run(sample('Notification', { notification_type: 'idle_prompt' }));
    run(sample('Notification', { notification_type: { a: 1 } }));
    assert.deepEqual(files(), []);
    run(sample('Notification', { notification_type: 'elicitation_dialog', message: 'm' }));
    assert.equal(readRecord(`session-${SESSION}.json`).notification, 'elicitation_dialog');
  });

  it('StopFailure: bekannter Fehler bleibt, unbekannter wird unknown', () => {
    run(sample('StopFailure', { error: 'rate_limit' }));
    assert.equal(readRecord(`session-${SESSION}.json`).error, 'rate_limit');
    run(sample('StopFailure', { error: 'SECRET-text' }));
    assert.equal(readRecord(`session-${SESSION}.json`).error, 'unknown');
  });

  it('Felder, die nicht zum Ereignis gehören, werden nicht übernommen', () => {
    run(sample('Stop', { tool_name: 'Bash', notification_type: 'permission_prompt', error: 'x' }));
    assert.deepEqual(Object.keys(readRecord(`session-${SESSION}.json`)).sort(), [
      'event',
      'sessionId',
      'ts',
      'v',
    ]);
  });

  it('Datei bleibt unter 1 KiB, auch mit maximal langen IDs', () => {
    const longId = 'a'.repeat(64);
    run(
      sample('PreToolUse', {
        agent_id: longId,
        agent_type: 'b'.repeat(64),
        tool_name: 'Bash',
        tool_input: { command: 'pnpm test' },
      }),
    );
    assert.ok(statSync(path.join(lobbyDir, `agent-${longId}.json`)).size <= 1024);
  });
});

describe('Nie übernommene Felder (I-1)', () => {
  it('Marker aus jedem nicht erlaubten Feld fehlen in allen Dateien', () => {
    const marker = 'MARKER-LEAK-4711';
    const events = [
      ['UserPromptSubmit', { prompt: marker }],
      [
        'PreToolUse',
        { tool_name: 'Bash', tool_input: { command: `pnpm test ${marker}`, description: marker } },
      ],
      [
        'PreToolUse',
        {
          tool_name: 'Agent',
          tool_input: { description: marker, prompt: marker, subagent_type: marker },
        },
      ],
      [
        'PostToolUse',
        {
          tool_name: 'Write',
          tool_input: { file_path: marker, content: marker },
          tool_response: marker,
        },
      ],
      ['PermissionRequest', { tool_name: `mcp__${marker}__x`, tool_input: { a: marker } }],
      ['Notification', { notification_type: 'permission_prompt', message: marker, title: marker }],
      ['StopFailure', { error: marker, error_details: marker, last_assistant_message: marker }],
      ['Stop', { last_assistant_message: marker }],
      ['SubagentStart', { agent_id: AGENT, agent_type: 'x', agent_transcript_path: marker }],
      ['Interrupt', { source: marker, reason: marker }],
      ['SessionStart', { source: marker }],
    ];
    for (const [event, extra] of events) {
      const input = sample(event, { cwd: marker, transcript_path: marker, ...extra });
      const result = run(input);
      assert.equal(result.status, 0);
      assert.ok(!result.stdout.includes(marker) && !result.stderr.includes(marker));
    }
    assert.ok(files().length > 0);
    for (const name of files()) {
      assert.ok(!readFileSync(path.join(lobbyDir, name), 'utf8').includes(marker), name);
    }
  });
});

describe('Dateien und Aufräumen (I-4, T-2)', () => {
  it('1 000 Ereignisse einer Sitzung ergeben genau eine Datei ohne Reste', () => {
    for (let i = 0; i < 1000; i += 1) {
      processEvent(sample(i % 2 === 0 ? 'PreToolUse' : 'PostToolUse', { tool_name: 'Read' }), env);
    }
    assert.deepEqual(files(), [`session-${SESSION}.json`]);
  });

  it('Ordner 0700, Dateien 0600', posixOnly, () => {
    run(sample('Stop'));
    assert.equal(statSync(lobbyDir).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(lobbyDir, `session-${SESSION}.json`)).mode & 0o777, 0o600);
  });

  it('zu offener Ordner wird auf 0700 gesetzt', posixOnly, () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o755 });
    run(sample('Stop'));
    assert.equal(statSync(lobbyDir).mode & 0o777, 0o700);
  });

  it('SubagentStop ersetzt nur die Datei des Subagenten durch einen Grabstein', () => {
    run(sample('PreToolUse', { tool_name: 'Read' }));
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'x' }));
    run(sample('SubagentStop', { agent_id: AGENT, agent_type: 'x' }));
    assert.deepEqual(files(), [GONE, `session-${SESSION}.json`]);
  });

  it('SessionEnd löscht Sitzung und ihre Subagenten, nicht fremde Dateien', () => {
    run(sample('Stop'));
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'x' }));
    run({ ...sample('Stop'), session_id: 'other-1' });
    run({
      ...sample('SubagentStart', { agent_id: 'zzz', agent_type: 'x' }),
      session_id: 'other-1',
    });
    writeFileSync(path.join(lobbyDir, 'agent-kaputt.json'), '{nope');
    writeFileSync(path.join(lobbyDir, 'agent-gross.json'), 'x'.repeat(5000));
    run(sample('SessionEnd', { reason: 'other' }));
    assert.deepEqual(files(), [
      'agent-gross.json',
      'agent-kaputt.json',
      'agent-zzz.json',
      'needs-user-other-1.json',
      'session-other-1.json',
    ]);
  });

  it('SessionStart löscht Dateien älter als 24 h, behält frische', () => {
    run({ ...sample('Stop'), session_id: 'old-1' });
    run({ ...sample('Stop'), session_id: 'new-1' });
    const old = new Date(Date.now() - 25 * 60 * 60_000);
    for (const name of ['session-old-1.json', 'needs-user-old-1.json']) {
      utimesSync(path.join(lobbyDir, name), old, old);
    }
    run(sample('SessionStart', { source: 'startup' }));
    assert.deepEqual(
      files(),
      ['needs-user-new-1.json', 'session-new-1.json', `session-${SESSION}.json`].sort(),
    );
  });

  it('Datei als Symlink: Ziel bleibt unverändert, Symlink wird ersetzt', posixOnly, () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    const target = path.join(home, 'target.txt');
    writeFileSync(target, 'ORIGINAL');
    symlinkSync(target, path.join(lobbyDir, `session-${SESSION}.json`));
    run(sample('Stop'));
    assert.equal(readFileSync(target, 'utf8'), 'ORIGINAL');
    assert.equal(readRecord(`session-${SESSION}.json`).event, 'Stop');
  });

  it('Ordner als Symlink: nichts wird geschrieben', posixOnly, () => {
    const elsewhere = path.join(home, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(path.dirname(lobbyDir), { recursive: true });
    symlinkSync(elsewhere, lobbyDir);
    const result = run(sample('Stop'));
    assert.equal(result.status, 0);
    assert.deepEqual(readdirSync(elsewhere), []);
  });

  it('agent-Datei als Symlink wird beim SessionEnd nicht gelesen', posixOnly, () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    const target = path.join(home, 'foreign.json');
    writeFileSync(target, JSON.stringify({ sessionId: SESSION }));
    symlinkSync(target, path.join(lobbyDir, 'agent-link.json'));
    run(sample('SessionEnd'));
    assert.ok(existsSync(path.join(lobbyDir, 'agent-link.json')));
  });

  it('SessionEnd liest agent-Dateien nur bis 1 KiB', () => {
    mkdirSync(lobbyDir, { recursive: true, mode: 0o700 });
    const withSize = (size) => {
      const base = JSON.stringify({ sessionId: SESSION, pad: '' });
      return base.slice(0, -2) + 'x'.repeat(size - base.length) + '"}';
    };
    writeFileSync(path.join(lobbyDir, 'agent-exakt.json'), withSize(1024));
    writeFileSync(path.join(lobbyDir, 'agent-zugross.json'), withSize(1025));
    run(sample('SessionEnd'));
    assert.deepEqual(files(), ['agent-zugross.json']);
  });

  it('XDG_STATE_HOME absolut wird genutzt, relativ ignoriert', () => {
    const xdg = path.join(home, 'xdg');
    run(sample('Stop'), { ...env, XDG_STATE_HOME: xdg });
    assert.ok(existsSync(path.join(xdg, 'cc-setup', 'lobby', `session-${SESSION}.json`)));
    run(sample('Stop'), { ...env, XDG_STATE_HOME: 'relativ/pfad' });
    assert.ok(existsSync(path.join(lobbyDir, `session-${SESSION}.json`)));
    assert.equal(existsSync(path.join(process.cwd(), 'relativ')), false);
  });

  it('resolveLobbyDir: ohne HOME und mit relativem HOME null', () => {
    assert.equal(resolveLobbyDir({}), null);
    assert.equal(resolveLobbyDir({ HOME: 'rel' }), null);
  });

  // Dieselbe Tabelle gilt für lobbyDir in apps/agent-dashboard/src/server/lobby-source.ts (#159).
  it('resolveLobbyDir: Ordner für XDG_STATE_HOME gesetzt, nicht gesetzt und relativ', () => {
    const xdg = path.join(home, 'xdg');
    const fromHome = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
    assert.equal(
      resolveLobbyDir({ HOME: home, XDG_STATE_HOME: xdg }),
      path.join(xdg, 'cc-setup', 'lobby'),
    );
    assert.equal(resolveLobbyDir({ HOME: home }), fromHome);
    assert.equal(resolveLobbyDir({ HOME: home, XDG_STATE_HOME: 'relativ/pfad' }), fromHome);
  });

  it('parallele Aufrufe: nie eine ungültige Datei, keine Temp-Reste (D-2)', async () => {
    const runs = Array.from(
      { length: 24 },
      (_, i) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [HOOK], {
            env,
            stdio: ['pipe', 'ignore', 'ignore'],
          });
          child.on('close', resolve);
          child.stdin.end(
            JSON.stringify(sample(i % 2 ? 'PreToolUse' : 'Stop', { tool_name: 'Read' })),
          );
        }),
    );
    assert.ok((await Promise.all(runs)).every((code) => code === 0));
    assert.deepEqual(files(), [`needs-user-${SESSION}.json`, `session-${SESSION}.json`]);
    assert.equal(readRecord(`session-${SESSION}.json`).v, 1);
  });
});

describe('Zeitgrenzen (D-1)', () => {
  it('offenes stdin: Abbruch nach etwa 1 s mit Exit 0 ohne Schreiben', async () => {
    const started = Date.now();
    const child = spawn(process.execPath, [HOOK], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.stdin.write('{"session_id":"');
    const code = await new Promise((resolve) => child.on('close', resolve));
    const elapsed = Date.now() - started;
    assert.equal(code, 0);
    assert.equal(output, '');
    assert.deepEqual(files(), []);
    assert.ok(elapsed >= 900 && elapsed < 3000, `Dauer ${elapsed} ms`);
  });

  it('ein normaler Aufruf dauert unter 200 ms (Median)', () => {
    run(sample('Stop'));
    const times = [];
    for (let i = 0; i < 7; i += 1) {
      const started = process.hrtime.bigint();
      run(sample('PreToolUse', { tool_name: 'Read' }));
      times.push(Number(process.hrtime.bigint() - started) / 1e6);
    }
    times.sort((a, b) => a - b);
    assert.ok(times[3] < 200, `Median ${times[3]} ms`);
  });
});

const stopWith = (tasks, extra = {}) => sample('Stop', { background_tasks: tasks, ...extra });
const NEEDS = `needs-user-${SESSION}.json`;
const GONE = `gone-${AGENT}.json`;

describe('Stop: waitingOn und Merkdatei (ADR 0009, Abschnitte 1 und 3)', () => {
  const waiting = {
    'Subagent läuft': [[{ type: 'subagent', id: 'x' }], 'agents'],
    'Subagent hinter vielen Einträgen': [
      [
        ...Array.from({ length: 10 }, () => ({ type: 'shell', command: 'sleep 1' })),
        { type: 'subagent' },
      ],
      'agents',
    ],
    'gh pr checks --watch': [[{ type: 'shell', command: 'gh pr checks 1 --watch' }], 'checks'],
    'cd && gh pr checks --watch': [
      [{ type: 'shell', command: 'cd /x && gh pr checks 1 --watch' }],
      'checks',
    ],
    'führende Leerzeichen': [[{ type: 'monitor', command: '   gh run watch 42' }], 'checks'],
    'timeout-Präfix': [
      [{ type: 'shell', command: 'timeout 600 gh pr checks 1 --watch' }],
      'checks',
    ],
    Semikolon: [[{ type: 'shell', command: 'cd /x; gh run watch' }], 'checks'],
  };
  for (const [name, [tasks, expected]] of Object.entries(waiting)) {
    it(`${name}: waitingOn ${expected}, keine Merkdatei`, () => {
      run(stopWith(tasks));
      assert.equal(readRecord(`session-${SESSION}.json`).waitingOn, expected);
      assert.deepEqual(files(), [`session-${SESSION}.json`]);
    });
  }

  const alarm = {
    'gh pr checks ohne --watch': [{ type: 'shell', command: 'gh pr checks 1' }],
    'echo gh run watch': [{ type: 'shell', command: 'echo gh run watch' }],
    'gh in Pipe-Hälfte': [{ type: 'shell', command: 'x | gh run watch' }],
    'falscher Typ': [{ type: 'workflow', command: 'gh run watch' }],
    'Befehl über 300 Zeichen': [{ type: 'shell', command: `${' '.repeat(300)}gh run watch` }],
    'nur Unbekanntes': [{ type: 'teammate' }, 5, null, 'text'],
    'leere Liste': [],
  };
  for (const [name, tasks] of Object.entries(alarm)) {
    it(`${name}: Merkdatei, kein waitingOn`, () => {
      run(stopWith(tasks));
      assert.equal(readRecord(`session-${SESSION}.json`).waitingOn, undefined);
      const marker = readRecord(NEEDS);
      assert.deepEqual(
        { event: marker.event, marker: marker.marker, sessionId: marker.sessionId },
        { event: 'Stop', marker: 'needs-user', sessionId: SESSION },
      );
    });
  }

  it('background_tasks fehlt oder ist kein Array: Merkdatei', () => {
    run(sample('Stop'));
    assert.ok(existsSync(path.join(lobbyDir, NEEDS)));
    rmSync(path.join(lobbyDir, NEEDS));
    run(stopWith({ type: 'subagent' }));
    assert.ok(existsSync(path.join(lobbyDir, NEEDS)));
  });

  describe('Frage an Marc bei laufenden Hintergrund-Aufgaben', () => {
    const agents = [{ type: 'subagent' }];
    const ask = (text) => stopWith(agents, { last_assistant_message: text });
    const hasMarker = () => existsSync(path.join(lobbyDir, NEEDS));

    it('letzter Absatz endet mit "?": Merkdatei, waitingOn bleibt', () => {
      run(ask('Ergebnis steht.\n\nSoll ich mergen?'));
      assert.ok(hasMarker());
      assert.equal(readRecord(`session-${SESSION}.json`).waitingOn, 'agents');
    });
    it('Leerraum nach dem Fragezeichen und lange Antwort: Frage zählt', () => {
      run(ask(`${'x'.repeat(5000)}\n\nWeiter so?  \n`));
      assert.ok(hasMarker());
    });
    it('Frage nur im vorletzten Absatz, Ende ohne Fragezeichen: keine Merkdatei', () => {
      run(ask('Soll ich mergen?\n\nIch warte auf den Agenten.'));
      assert.ok(!hasMarker());
    });
    it('Frage nur weit vor den letzten 500 Zeichen: keine Merkdatei', () => {
      run(ask(`Frage?\n\n${'x'.repeat(600)}`));
      assert.ok(!hasMarker());
    });
    for (const text of [
      'Ok.\n\n**Soll ich mergen?**',
      'Ok.\n\nSoll ich mergen? (ja/nein)',
      'Ok.\n\nSoll ich "mergen?"',
      'Ok.\n\nSoll ich `mergen?`',
      'Ok.\n\n_Soll ich mergen?_',
      '(Soll ich mergen?)',
      'Ok.\n\nSoll ich \u201Cmergen?\u201D',
      'Ok.\n\nErste Zeile\nzweite Zeile, mergen?',
      `Ok.\n\n${'x'.repeat(600)} mergen?`,
    ]) {
      it(`Frage erkannt: ${JSON.stringify(text.slice(-30))}`, () => {
        run(ask(text));
        assert.ok(hasMarker());
      });
    }
    it('"Fertig." ist keine Frage', () => {
      run(ask('Ok.\n\nFertig.'));
      assert.ok(!hasMarker());
    });
    it('kein oder kaputtes last_assistant_message: keine Merkdatei', () => {
      run(stopWith(agents));
      assert.ok(!hasMarker());
      run(ask(42));
      assert.ok(!hasMarker());
    });
    it('Frage ohne Hintergrund-Aufgaben: Merkdatei wie bisher', () => {
      run(stopWith([], { last_assistant_message: 'Fertig.' }));
      assert.ok(hasMarker());
    });
    it('Text wird nie gespeichert', () => {
      run(ask('Geheimer Satz?'));
      assert.ok(!readFileSync(path.join(lobbyDir, NEEDS), 'utf8').includes('Geheimer'));
      assert.ok(
        !readFileSync(path.join(lobbyDir, `session-${SESSION}.json`), 'utf8').includes('Geheimer'),
      );
    });
  });

  it('nur die ersten 50 Einträge zählen', () => {
    const tasks = Array.from({ length: 50 }, () => ({ type: 'shell', command: 'sleep 1' }));
    run(stopWith([...tasks, { type: 'subagent' }]));
    assert.equal(readRecord(`session-${SESSION}.json`).waitingOn, undefined);
    assert.ok(existsSync(path.join(lobbyDir, NEEDS)));
  });

  it('riesige, verschachtelte und kaputte background_tasks: Exit 0, gültige Dateien', () => {
    const huge = Array.from({ length: 10_000 }, () => ({
      type: 'shell',
      command: `${'&&'.repeat(5000)} ${'a'.repeat(2000)}`,
      nested: { a: { b: [1, 2, { c: 3 }] } },
    }));
    for (const tasks of [huge, [{ type: { x: 1 }, command: { y: 2 } }], [[[]]]]) {
      const result = run(stopWith(tasks));
      assert.equal(result.status, 0);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, '');
    }
    assert.ok(existsSync(path.join(lobbyDir, NEEDS)));
  });

  it('Stop mit agent_id: keine Merkdatei, kein waitingOn', () => {
    run(stopWith([], { agent_id: AGENT, agent_type: 'x' }));
    assert.deepEqual(files(), [`agent-${AGENT}.json`]);
    assert.equal(readRecord(`agent-${AGENT}.json`).waitingOn, undefined);
  });

  it('zwei Sitzungen: Merkdateien strikt je sessionId', () => {
    run(stopWith([]));
    run({ ...stopWith([]), session_id: 'other-1' });
    run({ ...sample('UserPromptSubmit', { prompt: 'hallo' }), session_id: 'other-1' });
    assert.deepEqual(
      files().filter((n) => n.startsWith('needs-user-')),
      [NEEDS],
    );
  });

  it('Befehl und Aufgabentexte werden nie gespeichert', () => {
    const secret = 'SECRET-CMD-4711';
    run(
      stopWith([
        { type: 'shell', command: `gh run watch ${secret}`, description: secret },
        { type: 'subagent', agent_type: secret, description: secret },
      ]),
    );
    run(stopWith([{ type: 'shell', command: `echo ${secret}`, description: secret }]));
    for (const name of files()) {
      assert.ok(!readFileSync(path.join(lobbyDir, name), 'utf8').includes(secret), name);
      assert.ok(statSync(path.join(lobbyDir, name)).size <= 1024);
    }
  });
});

describe('Merkdatei löschen und behalten (ADR 0009, Abschnitt 2)', () => {
  const needs = () => existsSync(path.join(lobbyDir, NEEDS));
  beforeEach(() => run(stopWith([])));

  it('UserPromptSubmit von Marc löscht sie, Sitzungsdatei wird geschrieben', () => {
    run(sample('UserPromptSubmit', { prompt: 'weiter bitte' }));
    assert.equal(needs(), false);
    assert.equal(readRecord(`session-${SESSION}.json`).event, 'UserPromptSubmit');
  });

  it('UserPromptSubmit ohne prompt-Text zählt als Marc', () => {
    run(sample('UserPromptSubmit'));
    assert.equal(needs(), false);
  });

  // Die Präfixe stammen aus Beobachtung der Moderator-Sitzung, nicht aus offizieller Doku.
  const automatic = [
    '<task-notification>x',
    '  \n<task-notification> y',
    'Another Claude session sent a message:\n<agent-message from="reviewer">ok</agent-message>',
    '<agent-message from="a7a01b49dbd7e617b">\n[Subagent hand-back] text',
    '<system-reminder>\nhinweis',
    // Mitschnitt (Transkript origin.kind): Hand-back-Rumpf ohne Rahmen, Fortsetzung nach dem Limit.
    '[Subagent hand-back] The text below is the final report of a subagent',
    'Your claude.ai usage limit has reset. Continue the task you were working on',
  ];
  for (const prompt of automatic) {
    it(`Automatik-Präfix ${JSON.stringify(prompt)} lässt sie stehen`, () => {
      run(sample('UserPromptSubmit', { prompt }));
      assert.equal(needs(), true);
      assert.equal(readRecord(`session-${SESSION}.json`).event, 'UserPromptSubmit');
    });
  }

  it('Stop(needs-user), Automatik-Eingabe, Stop mit Hintergrund-Aufgaben: Merkdatei bleibt', () => {
    run(sample('UserPromptSubmit', { prompt: '<agent-message from="x">\n[Subagent hand-back]' }));
    run(stopWith([{ type: 'subagent', id: 'x' }]));
    run(sample('UserPromptSubmit', { prompt: '<task-notification>\n<task-id>x' }));
    run(stopWith([{ type: 'shell', command: 'gh pr checks 1 --watch' }]));
    assert.equal(needs(), true);
    assert.equal(readRecord(`session-${SESSION}.json`).waitingOn, 'checks');
  });

  it('Präfix nicht am Anfang oder hinter 100 Zeichen zählt als Marc', () => {
    run(sample('UserPromptSubmit', { prompt: 'bitte <task-notification>' }));
    assert.equal(needs(), false);
    run(stopWith([]));
    run(sample('UserPromptSubmit', { prompt: `${' x'.repeat(60)}<task-notification>` }));
    assert.equal(needs(), false);
  });

  for (const event of ['Interrupt', 'SessionStart']) {
    it(`${event} löscht sie`, () => {
      run(sample(event));
      assert.equal(needs(), false);
    });
  }

  it('SessionEnd löscht Merkdatei und Grabsteine der Sitzung, nicht fremde', () => {
    run(sample('SubagentStop', { agent_id: AGENT }));
    run({ ...sample('SubagentStop', { agent_id: 'fremd' }), session_id: 'other-1' });
    run({ ...stopWith([]), session_id: 'other-1' });
    run(sample('SessionEnd'));
    assert.deepEqual(files(), [
      'gone-fremd.json',
      'needs-user-other-1.json',
      'session-other-1.json',
    ]);
  });

  const keeping = [
    ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }],
    ['PostToolUse', { tool_name: 'Read' }],
    ['PostToolUseFailure', { tool_name: 'Read' }],
    ['PermissionRequest', { tool_name: 'Edit' }],
    ['Notification', { notification_type: 'permission_prompt' }],
    ['SubagentStart', { agent_id: AGENT, agent_type: 'x' }],
    ['SubagentStop', { agent_id: AGENT, agent_type: 'x' }],
    ['StopFailure', { error: 'rate_limit' }],
    ['UserPromptSubmit', { prompt: 'hi', agent_id: AGENT }],
  ];
  for (const [event, extra] of keeping) {
    it(`${event} lässt sie stehen`, () => {
      run(sample(event, extra));
      assert.equal(needs(), true);
    });
  }
});

describe('Grabsteine (ADR 0009, Abschnitt 4)', () => {
  it('SubagentStop schreibt gone-<id>.json und löscht die Agentendatei', () => {
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'x' }));
    run(sample('SubagentStop', { agent_id: AGENT, agent_type: 'x' }));
    assert.deepEqual(files(), [GONE]);
    const record = readRecord(GONE);
    assert.deepEqual(
      {
        event: record.event,
        marker: record.marker,
        sessionId: record.sessionId,
        agentId: record.agentId,
      },
      { event: 'SubagentStop', marker: 'agent-gone', sessionId: SESSION, agentId: AGENT },
    );
  });

  it('PostToolUse nach SubagentStop legt keine Agentendatei an (Überholung)', () => {
    run(sample('SubagentStop', { agent_id: AGENT, agent_type: 'x' }));
    run(sample('PostToolUse', { agent_id: AGENT, agent_type: 'x', tool_name: 'Read' }));
    run(sample('SubagentStart', { agent_id: AGENT, agent_type: 'x' }));
    assert.deepEqual(files(), [GONE]);
  });

  it('SubagentStop ohne agent_id schreibt nichts', () => {
    run(sample('SubagentStop'));
    assert.deepEqual(files(), []);
  });

  for (const event of ['SubagentStop', 'Stop']) {
    it(`${event}: Grabsteine älter als 10 min fallen samt Agentendatei weg`, () => {
      run(sample('SubagentStop', { agent_id: 'alt1' }));
      run(sample('SubagentStop', { agent_id: 'neu1' }));
      writeFileSync(path.join(lobbyDir, 'agent-alt1.json'), '{}');
      const old = new Date(Date.now() - 11 * 60_000);
      utimesSync(path.join(lobbyDir, 'gone-alt1.json'), old, old);
      run(
        sample(event, {
          agent_id: event === 'Stop' ? undefined : 'neu2',
          background_tasks: [{ type: 'subagent' }],
        }),
      );
      assert.equal(existsSync(path.join(lobbyDir, 'gone-alt1.json')), false);
      assert.equal(existsSync(path.join(lobbyDir, 'agent-alt1.json')), false);
      assert.ok(existsSync(path.join(lobbyDir, 'gone-neu1.json')));
    });
  }

  it('SessionStart löscht alte Grabsteine und Merkdateien (24 h)', () => {
    run({ ...stopWith([]), session_id: 'old-1' });
    run({ ...sample('SubagentStop', { agent_id: 'alt2' }), session_id: 'old-1' });
    const old = new Date(Date.now() - 25 * 60 * 60_000);
    for (const name of ['needs-user-old-1.json', 'gone-alt2.json']) {
      utimesSync(path.join(lobbyDir, name), old, old);
    }
    run(sample('SessionStart', { source: 'startup' }));
    assert.deepEqual(files(), ['session-old-1.json', `session-${SESSION}.json`]);
  });
});
