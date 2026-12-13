import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from './lobby-board.mjs';

const SCRIPT = fileURLToPath(new URL('./lobby-board.mjs', import.meta.url));
const SESSION = 'c3849a6f-673f-4582-a281-3b484f2164fa';
const posixOnly = { skip: process.platform === 'win32' ? 'POSIX-only' : false };

let home;
let lobbyDir;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-board-'));
  lobbyDir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const boardFile = (session = SESSION) => path.join(lobbyDir, `board-${session}.json`);
const readBoardFile = () => JSON.parse(readFileSync(boardFile(), 'utf8'));
const ids = () => readBoardFile().entries.map((e) => e.id);

/** Führt das Kommando im selben Prozess aus; `env` überschreibt einzelne Variablen. */
function run(argv, env = {}, now = new Date('2026-12-13T20:00:00Z')) {
  const out = [];
  const err = [];
  const code = main({
    argv,
    env: { HOME: home, CLAUDE_CODE_SESSION_ID: SESSION, ...env },
    now,
    io: { log: (line) => out.push(line), error: (line) => err.push(line) },
  });
  return { code, out, err };
}

describe('lobby-board: add, list, done, clear', () => {
  it('add legt die Datei board-<sessionId>.json mit dem Eintrag an', () => {
    assert.equal(run(['add', 'q1', 'Soll ich mergen?']).code, 0);
    assert.deepEqual(readBoardFile(), {
      v: 1,
      sessionId: SESSION,
      entries: [{ id: 'q1', text: 'Soll ich mergen?', ts: '2026-12-13T20:00:00.000Z' }],
    });
  });

  it('list gibt id und Text aus', () => {
    run(['add', 'q1', 'Erste Frage']);
    run(['add', 'q2', 'Zweite Frage']);
    assert.deepEqual(run(['list']).out, ['q1\tErste Frage', 'q2\tZweite Frage']);
  });

  it('list ohne Board gibt nichts aus und meldet Erfolg', () => {
    assert.deepEqual(run(['list']), { code: 0, out: [], err: [] });
  });

  it('add mit bekannter ID ersetzt den Text, der Zeitstempel bleibt', () => {
    run(['add', 'q1', 'alt']);
    run(['add', 'q1', 'neu'], {}, new Date('2026-12-13T21:00:00Z'));
    assert.deepEqual(readBoardFile().entries, [
      { id: 'q1', text: 'neu', ts: '2026-12-13T20:00:00.000Z' },
    ]);
  });

  it('add mit bekannter ID erneuert den Zeitstempel eines Eintrags älter als 4 h', () => {
    run(['add', 'q1', 'alt']);
    run(['add', 'q1', 'neu'], {}, new Date('2026-12-14T00:00:01Z'));
    assert.deepEqual(readBoardFile().entries, [
      { id: 'q1', text: 'neu', ts: '2026-12-14T00:00:01.000Z' },
    ]);
  });

  it('add mit bekannter ID behält den Zeitstempel genau an der 4-h-Grenze', () => {
    run(['add', 'q1', 'alt']);
    run(['add', 'q1', 'neu'], {}, new Date('2026-12-14T00:00:00Z'));
    assert.equal(readBoardFile().entries[0].ts, '2026-12-13T20:00:00.000Z');
  });

  it('done entfernt nur den Eintrag; der letzte löscht die Datei', () => {
    run(['add', 'q1', 'a']);
    run(['add', 'q2', 'b']);
    run(['done', 'q1']);
    assert.deepEqual(ids(), ['q2']);
    run(['done', 'q2']);
    assert.equal(existsSync(boardFile()), false);
  });

  it('done mit unbekannter ID ist kein Fehler', () => {
    run(['add', 'q1', 'a']);
    assert.equal(run(['done', 'zzz']).code, 0);
    assert.equal(readBoardFile().entries.length, 1);
  });

  it('clear löscht das Board', () => {
    run(['add', 'q1', 'a']);
    assert.equal(run(['clear']).code, 0);
    assert.equal(existsSync(boardFile()), false);
  });

  it('zwei Sitzungen haben getrennte Boards', () => {
    run(['add', 'q1', 'a']);
    run(['add', 'q9', 'b'], { CLAUDE_CODE_SESSION_ID: 'other-1' });
    assert.deepEqual(ids(), ['q1']);
    assert.ok(existsSync(boardFile('other-1')));
  });

  it('Datei ist höchstens 1 KiB und nur für den Besitzer lesbar', posixOnly, () => {
    run(['add', 'q1', 'a']);
    assert.ok(statSync(boardFile()).size <= 1024);
    assert.equal(statSync(boardFile()).mode & 0o077, 0);
  });
});

describe('lobby-board: Sitzungs-ID', () => {
  it('ohne CLAUDE_CODE_SESSION_ID: Fehler, nichts geschrieben', () => {
    const result = run(['add', 'q1', 'a'], { CLAUDE_CODE_SESSION_ID: undefined });
    assert.equal(result.code, 1);
    assert.equal(existsSync(lobbyDir), false);
  });

  for (const bad of ['', '../x', 'a/b', 'a'.repeat(65), 'a b']) {
    it(`ungültige Sitzungs-ID ${JSON.stringify(bad)}: Fehler`, () => {
      assert.equal(run(['list'], { CLAUDE_CODE_SESSION_ID: bad }).code, 1);
    });
  }

  it('als Prozess mit der Umgebungsvariable (wie im Bash-Werkzeug)', () => {
    const env = { HOME: home, PATH: process.env.PATH, CLAUDE_CODE_SESSION_ID: SESSION };
    const result = spawnSync(process.execPath, [SCRIPT, 'add', 'q1', 'Kurz'], {
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0);
    assert.deepEqual(ids(), ['q1']);
  });
});

describe('lobby-board: Eingaben werden geprüft', () => {
  const rejected = [
    [['add', 'bad id', 'x'], 'ID mit Leerzeichen'],
    [['add', '../x', 'x'], 'ID mit Pfad'],
    [['add', 'a'.repeat(25), 'x'], 'ID zu lang'],
    [['add', '', 'x'], 'leere ID'],
    [['add', 'q1', ''], 'leerer Text'],
    [['add', 'q1', 'x'.repeat(61)], 'Text zu lang'],
    [['add', 'q1', 'a\nb'], 'Zeilenumbruch'],
    [['add', 'q1', '<b>x</b>'], 'spitze Klammern'],
    [['add', 'q1', 'a\u001b[31m'], 'Steuerzeichen'],
    [['add', 'q1'], 'Text fehlt'],
    [['add', 'q1', 'a', 'extra'], 'zusätzliches Argument'],
    [['done'], 'done ohne ID'],
    [['done', 'bad id'], 'done mit ungültiger ID'],
    [['list', 'x'], 'list mit Argument'],
    [['clear', 'x'], 'clear mit Argument'],
    [['bogus'], 'unbekanntes Kommando'],
    [[], 'kein Kommando'],
  ];
  for (const [argv, name] of rejected) {
    it(`${name}: Exit 1, keine Datei`, () => {
      const result = run(argv);
      assert.equal(result.code, 1);
      assert.equal(result.err.length, 1);
      assert.equal(existsSync(boardFile()), false);
    });
  }

  it('Umlaute und einfache Zeichensetzung sind erlaubt', () => {
    assert.equal(run(['add', 'q1', 'Größe: ok (ja/nein)?']).code, 0);
  });

  it('sechster Eintrag wird abgelehnt (höchstens 5)', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) assert.equal(run(['add', id, 'x']).code, 0);
    assert.equal(run(['add', 'f', 'x']).code, 1);
    assert.equal(readBoardFile().entries.length, 5);
  });

  it('Mehrbyte-Zeichen: Datei bleibt höchstens 1 KiB, sonst wird abgelehnt', () => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      const code = run(['add', id, 'ä'.repeat(60)]).code;
      assert.ok(statSync(boardFile()).size <= 1024);
      if (code !== 0) break;
    }
  });

  it('Fehlermeldungen enthalten keine Pfade', () => {
    const result = run(['add', 'bad id', 'x']);
    assert.ok(!result.err.join('').includes(home));
  });
});

describe('lobby-board: beschädigte und fremde Dateien', () => {
  beforeEach(() => {
    run(['add', 'q0', 'x']);
    run(['clear']);
  });
  const corrupt = (content) => writeFileSync(boardFile(), content);

  it('beschädigte Datei: list meldet Fehler, add ersetzt sie', () => {
    corrupt('{nope');
    assert.equal(run(['list']).code, 1);
    assert.equal(run(['add', 'q1', 'neu']).code, 0);
    assert.deepEqual(ids(), ['q1']);
  });

  it('Datei einer anderen Sitzung gilt als beschädigt', () => {
    corrupt(JSON.stringify({ v: 1, sessionId: 'fremd', entries: [] }));
    assert.equal(run(['list']).code, 1);
  });

  it('ungültige Einträge werden verworfen, list gibt keine Steuerzeichen aus', () => {
    const good = { id: 'q1', text: 'ok', ts: '2026-12-13T20:00:00.000Z' };
    corrupt(
      JSON.stringify({
        v: 1,
        sessionId: SESSION,
        entries: [
          good,
          { id: 'q2', text: 'boese\u001b[31m', ts: good.ts },
          { id: 'q 3', text: 'x', ts: good.ts },
          { id: 'q4', text: 'x', ts: 'gestern' },
          { id: 'q5', text: 'x' },
          'text',
          null,
        ],
      }),
    );
    const result = run(['list']);
    assert.deepEqual(result, { code: 0, out: ['q1\tok'], err: [] });
    assert.doesNotMatch(result.out.join(''), /[\u0000-\u0008\u000b-\u001f\u007f]/);
  });

  it('clear funktioniert bei Datei mit ungültigen Einträgen', () => {
    corrupt(JSON.stringify({ v: 1, sessionId: SESSION, entries: [{ id: 1 }] }));
    assert.equal(run(['clear']).code, 0);
    assert.equal(existsSync(boardFile()), false);
  });

  it('zu große Datei gilt als beschädigt', () => {
    corrupt('x'.repeat(5000));
    assert.equal(run(['list']).code, 1);
  });

  it('Symlink als Board-Datei: Ziel bleibt unverändert', posixOnly, () => {
    const target = path.join(home, 'ziel.txt');
    writeFileSync(target, 'unberührt');
    symlinkSync(target, boardFile());
    assert.equal(run(['list']).code, 1);
    run(['add', 'q1', 'x']);
    assert.equal(readFileSync(target, 'utf8'), 'unberührt');
  });
});
