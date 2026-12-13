import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOBBY_ACTIVITIES, type AgentInfo, type LobbyMemberRecord } from '@cc-setup/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOBBY_MAX_SCANNED, createLobbySource, lobbyDir, lobbyEtag } from './lobby-source.js';

const NOW = new Date('2026-12-12T10:00:00.000Z');
const AGENT: AgentInfo = { name: 'backend', description: 'x' };

function record(overrides: Partial<LobbyMemberRecord> = {}): LobbyMemberRecord {
  return {
    v: 1,
    ts: '2026-12-12T09:59:50.000Z',
    event: 'PreToolUse',
    sessionId: 'abc-1',
    tool: 'Edit',
    ...overrides,
  };
}

let dir: string;
let root: string;

function write(name: string, content: unknown): void {
  fs.writeFileSync(
    path.join(dir, name),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

function source(logs: string[] = []) {
  return createLobbySource({
    dir,
    now: () => NOW.getTime(),
    readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
    log: (m) => logs.push(m),
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-test-'));
  dir = path.join(root, 'lobby');
  fs.mkdirSync(dir);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

type EnvTable = Record<string, string | undefined>;

describe('lobbyDir', () => {
  it('uses an absolute XDG_STATE_HOME even when HOME is missing', () => {
    expect(lobbyDir({ XDG_STATE_HOME: '/x/state' })).toBe(
      path.join('/x/state', 'cc-setup', 'lobby'),
    );
  });

  it('(#177) matches resolveLobbyDir of the hook for every XDG_STATE_HOME x HOME case', async () => {
    const hookUrl = new URL('../../../../.claude/hooks/lobby-event.mjs', import.meta.url).href;
    const hook = (await import(/* @vite-ignore */ hookUrl)) as {
      resolveLobbyDir: (env: EnvTable) => string | null;
    };
    const xdgCases: (string | undefined)[] = [undefined, '/x/state', 'relative', ''];
    const homeCases: (string | undefined)[] = [undefined, 'relative', '', '/h'];
    for (const XDG_STATE_HOME of xdgCases) {
      for (const HOME of homeCases) {
        const env: EnvTable = {};
        if (XDG_STATE_HOME !== undefined) env.XDG_STATE_HOME = XDG_STATE_HOME;
        if (HOME !== undefined) env.HOME = HOME;
        expect(lobbyDir(env), JSON.stringify(env)).toBe(hook.resolveLobbyDir(env));
      }
    }
  });

  it('(T-5) uses XDG_STATE_HOME when absolute, else HOME/.local/state', () => {
    expect(lobbyDir({ XDG_STATE_HOME: '/x/state', HOME: '/h' })).toBe(
      path.join('/x/state', 'cc-setup', 'lobby'),
    );
    expect(lobbyDir({ HOME: '/h' })).toBe(path.join('/h', '.local', 'state', 'cc-setup', 'lobby'));
    expect(lobbyDir({ XDG_STATE_HOME: 'relative', HOME: '/h' })).toBe(
      path.join('/h', '.local', 'state', 'cc-setup', 'lobby'),
    );
  });

  it('returns null without an absolute HOME (#177)', () => {
    expect(lobbyDir({})).toBeNull();
    expect(lobbyDir({ HOME: 'relative' })).toBeNull();
    expect(lobbyDir({ HOME: '' })).toBeNull();
    expect(lobbyDir({ XDG_STATE_HOME: 'relative' })).toBeNull();
  });
});

describe('reading the lobby folder', () => {
  it('(#177) does nothing without an absolute HOME: empty snapshot, no error', async () => {
    vi.stubEnv('XDG_STATE_HOME', '');
    vi.stubEnv('HOME', '');
    try {
      const logs: string[] = [];
      const snapshot = await createLobbySource({
        now: () => NOW.getTime(),
        readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
        log: (m) => logs.push(m),
      })();
      expect(snapshot.active).toEqual([]);
      expect(snapshot.errors).toEqual([]);
      expect(logs).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('options.dir takes precedence over lobbyDir(process.env)', async () => {
    const stateHome = path.join(root, 'state');
    fs.mkdirSync(path.join(stateHome, 'cc-setup', 'lobby'), { recursive: true });
    fs.writeFileSync(
      path.join(stateHome, 'cc-setup', 'lobby', 'session-abc-1.json'),
      JSON.stringify(record()),
    );
    vi.stubEnv('XDG_STATE_HOME', stateHome);
    try {
      const snapshot = await source()();
      expect(snapshot.active).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('returns members with a category from LOBBY_ACTIVITIES and does not modify the folder', async () => {
    write('session-abc-1.json', record());
    write('agent-a1.json', record({ agentId: 'a1', agentType: 'security', event: 'PreToolUse' }));
    const before = fs.readdirSync(dir).sort();
    const snapshot = await source()();
    expect(snapshot.active).toHaveLength(2);
    for (const member of snapshot.active) expect(LOBBY_ACTIVITIES).toContain(member.activity);
    expect(snapshot.active.map((m) => m.activity).sort()).toEqual([
      'analyzing-security',
      'writing-code',
    ]);
    expect(snapshot.idle.map((a) => a.name)).toEqual(['backend']);
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });

  it('returns an empty snapshot without errors when the folder is missing', async () => {
    fs.rmSync(dir, { recursive: true });
    const snapshot = await source()();
    expect(snapshot.active).toEqual([]);
    expect(snapshot.idle).toHaveLength(1);
    expect(snapshot.errors).toEqual([]);
  });

  it('returns an empty snapshot when the folder is empty', async () => {
    const snapshot = await source()();
    expect(snapshot.active).toEqual([]);
    expect(snapshot.errors).toEqual([]);
  });

  it('skips broken, oversized and invalid files with errors that name no path', async () => {
    write('session-good.json', record({ sessionId: 'good' }));
    write('session-broken.json', '{not json');
    write('session-big.json', JSON.stringify(record({ sessionId: 'big' })) + ' '.repeat(2000));
    write('session-bad.json', record({ sessionId: 'bad', tool: 'Nope' as never }));
    const logs: string[] = [];
    const snapshot = await source(logs)();
    expect(snapshot.active.map((m) => m.key)).toEqual(['session:good']);
    expect(snapshot.errors.length).toBeGreaterThanOrEqual(1);
    expect(snapshot.errors.every((e) => e.source === 'activity')).toBe(true);
    const text = JSON.stringify(snapshot) + logs.join('\n');
    expect(text).not.toContain(root);
    expect(text).not.toContain('/home');
    expect(text).not.toContain('session-broken');
  });

  it('ignores foreign file names and subfolders', async () => {
    write('session-good.json', record({ sessionId: 'good' }));
    write('notes.json', record({ sessionId: 'other' }));
    write('session-x.json.tmp', record({ sessionId: 'tmp' }));
    write('session-..json', record({ sessionId: 'dots' }));
    fs.mkdirSync(path.join(dir, 'session-dir.json'));
    const snapshot = await source()();
    expect(snapshot.active.map((m) => m.key)).toEqual(['session:good']);
  });

  const board = (sessionId: string, entries: { id: string; ts?: string }[]): string =>
    JSON.stringify({
      v: 1,
      sessionId,
      entries: entries.map(({ id, ts }) => ({
        id,
        text: 'Frage',
        ts: ts ?? '2026-12-12T09:59:00.000Z',
      })),
    });

  it('reads board and gone files, ignores other prefixes and bad names (ADR 0009)', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    write('board-s1.json', board('s1', [{ id: 'q1' }]));
    write('agent-a1.json', record({ agentId: 'a1', agentType: 'security', event: 'PreToolUse' }));
    write('gone-a1.json', record({ event: 'SubagentStop', agentId: 'a1', marker: 'agent-gone' }));
    write('board-..json', board('x', [{ id: 'q1' }]));
    write('board-s1.json.tmp', record({ sessionId: 'tmp' }));
    write('needs-user-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    write('gone-.json', record({ sessionId: 'y' }));
    write('other-s1.json', record({ sessionId: 'z' }));
    const snapshot = await source()();
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.active.map((m) => [m.key, m.needsUser, m.questionIds])).toEqual([
      ['session:s1', true, ['q1']],
    ]);
  });

  it('keeps boards of two sessions apart and shows no alarm for an empty board', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    write('session-s2.json', record({ sessionId: 's2', event: 'Stop' }));
    write('board-s1.json', board('s1', [{ id: 'q1' }]));
    write('board-s2.json', board('s2', []));
    const snapshot = await source()();
    const byKey = Object.fromEntries(snapshot.active.map((m) => [m.key, m.needsUser]));
    expect(byKey).toEqual({ 'session:s1': true, 'session:s2': undefined });
  });

  it('does not show an entry older than 4 h as an alarm', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    write('board-s1.json', board('s1', [{ id: 'q1', ts: '2026-12-12T05:00:00.000Z' }]));
    expect((await source()()).active[0]?.needsUser).toBeUndefined();
  });

  it('fail-visible: a corrupt board file still shows the alarm and reports an error', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    fs.writeFileSync(path.join(dir, 'board-s1.json'), '{nope');
    const snapshot = await source()();
    expect(snapshot.active[0]?.needsUser).toBe(true);
    expect(snapshot.errors.map((e) => e.message)).toEqual(['Eine Zustandsdatei ist ungültig']);
  });

  it('fail-visible: a board whose sessionId differs from the file name shows the alarm', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    write('board-s1.json', board('s2', [{ id: 'q1' }]));
    const snapshot = await source()();
    expect(snapshot.active[0]?.needsUser).toBe(true);
    expect(snapshot.active[0]?.questionIds).toEqual(['unreadable']);
    expect(snapshot.errors).toHaveLength(1);
  });

  it('ignores a board file name with an underscore (session ids allow only [A-Za-z0-9-])', async () => {
    write('session-s_1.json', record({ sessionId: 's_1', event: 'Stop' }));
    write('board-s_1.json', board('s_1', [{ id: 'q1' }]));
    expect((await source()()).active[0]?.needsUser).toBeUndefined();
  });

  it('fail-visible: a board file that is too large still shows the alarm', async () => {
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    fs.writeFileSync(path.join(dir, 'board-s1.json'), 'x'.repeat(5000));
    expect((await source()()).active[0]?.needsUser).toBe(true);
  });

  it('(T-5) ignores a symlinked board file like any other symlink (no alarm from foreign content)', async () => {
    const outside = path.join(root, 'outside-board.json');
    fs.writeFileSync(outside, board('s1', [{ id: 'q1' }]));
    try {
      fs.symlinkSync(outside, path.join(dir, 'board-s1.json'));
    } catch {
      return; // Symlinks sind ohne Rechte nicht anlegbar (Windows).
    }
    write('session-s1.json', record({ sessionId: 's1', event: 'Stop' }));
    const snapshot = await source()();
    expect(snapshot.active[0]?.needsUser).toBeUndefined();
    expect(snapshot.errors).toEqual([]);
  });

  it('(T-5) does not follow symlinked files', async () => {
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify(record({ sessionId: 'evil' })));
    try {
      fs.symlinkSync(outside, path.join(dir, 'session-evil.json'));
    } catch {
      return; // Symlinks sind auf diesem System nicht erlaubt.
    }
    write('session-good.json', record({ sessionId: 'good' }));
    const snapshot = await source()();
    expect(snapshot.active.map((m) => m.key)).toEqual(['session:good']);
  });

  it('(T-5) does not follow a symlinked folder', async () => {
    const real = path.join(root, 'real');
    fs.mkdirSync(real);
    fs.writeFileSync(
      path.join(real, 'session-evil.json'),
      JSON.stringify(record({ sessionId: 'evil' })),
    );
    fs.rmSync(dir, { recursive: true });
    try {
      fs.symlinkSync(real, dir, 'dir');
    } catch {
      return;
    }
    const snapshot = await source()();
    expect(snapshot.active).toEqual([]);
    expect(snapshot.errors).toHaveLength(1);
  });

  it('reports an error when the folder is a file', async () => {
    fs.rmSync(dir, { recursive: true });
    fs.writeFileSync(dir, 'x');
    const snapshot = await source()();
    expect(snapshot.errors.map((e) => e.source)).toEqual(['activity']);
  });

  // Unter Windows ist jeder Zugriff auf frisch angelegte Dateien langsam (Virenscanner, im CI-Lauf
  // rund 100 ms je Datei): Fixtures einmalig im Hook, die Tests selbst mit großzügigem Timeout.
  // Die Prüfungen (Lesezahl, Kürzung, Fehlermeldung) bleiben unverändert.
  describe('large folders', { timeout: 60_000 }, () => {
    let fixtureRoot: string;
    let bigDir: string;
    let fiftyDir: string;
    let fiftyOneDir: string;

    function fill(target: string, count: number, withType: boolean): void {
      fs.mkdirSync(target);
      for (let i = 0; i < count; i++) {
        const id = `a${String(i)}`;
        fs.writeFileSync(
          path.join(target, `agent-${id}.json`),
          JSON.stringify(
            record(withType ? { agentId: id, agentType: 'backend' } : { agentId: id }),
          ),
        );
      }
    }

    beforeAll(() => {
      fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lobby-big-'));
      bigDir = path.join(fixtureRoot, 'big');
      fiftyDir = path.join(fixtureRoot, 'fifty');
      fill(bigDir, 500, true);
      fs.writeFileSync(path.join(bigDir, 'session-abc-1.json'), JSON.stringify(record()));
      fill(fiftyDir, 50, false);
      fiftyOneDir = path.join(fixtureRoot, 'fifty-one');
      fill(fiftyOneDir, 51, false);
    }, 60_000);
    afterAll(() => {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    });

    it('(D-2) 500 files: at most 50 files are read and 50 members shown', async () => {
      const reads: string[] = [];
      const snapshot = await createLobbySource({
        dir: bigDir,
        now: () => NOW.getTime(),
        readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
        readFile: (file) => {
          reads.push(file);
          return fs.promises.readFile(file, 'utf8');
        },
      })();
      expect(reads.length).toBeLessThanOrEqual(50);
      expect(snapshot.active.length).toBeLessThanOrEqual(50);
    });

    it('(D-2) 500 files: only the first LOBBY_MAX_SCANNED names are examined and truncation is reported', async () => {
      const reads: string[] = [];
      const snapshot = await createLobbySource({
        dir: bigDir,
        now: () => NOW.getTime(),
        readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
        readFile: (file) => {
          reads.push(path.basename(file));
          return fs.promises.readFile(file, 'utf8');
        },
      })();
      const allowed = fs.readdirSync(bigDir).sort().slice(0, LOBBY_MAX_SCANNED);
      expect(reads.every((name) => allowed.includes(name))).toBe(true);
      expect(snapshot.errors.some((e) => e.source === 'activity')).toBe(true);
    });

    it('(D-2) shows no truncation error with exactly 50 files', async () => {
      const snapshot = await createLobbySource({
        dir: fiftyDir,
        now: () => NOW.getTime(),
        readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
      })();
      expect(snapshot.errors.filter((e) => e.source === 'activity')).toEqual([]);
    });
    it('(D-2) reports an error when more than 50 files were dropped', async () => {
      const snapshot = await createLobbySource({
        dir: fiftyOneDir,
        now: () => NOW.getTime(),
        readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
      })();
      expect(snapshot.errors.map((e) => e.source)).toContain('activity');
      expect(snapshot.active.length).toBeLessThanOrEqual(50);
    });
  });

  it('skips a file deleted between readdir and open without an error', async () => {
    write('session-abc-1.json', record());
    write('session-gone.json', record({ sessionId: 'gone' }));
    const snapshot = await createLobbySource({
      dir,
      now: () => NOW.getTime(),
      readAgentList: () => Promise.resolve({ agents: [AGENT], unreadable: 0 }),
      readFile: (file) =>
        path.basename(file) === 'session-gone.json'
          ? Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }))
          : Promise.resolve(JSON.stringify(record())),
    })();
    expect(snapshot.errors).toEqual([]);
    expect(snapshot.active).toHaveLength(1);
  });

  it('(D-2) aged entries are not shown', async () => {
    write('session-old.json', record({ sessionId: 'old', ts: '2026-12-12T08:00:00.000Z' }));
    const snapshot = await source()();
    expect(snapshot.active).toEqual([]);
  });

  it('skips the agent list with an error when it cannot be read', async () => {
    const snapshot = await createLobbySource({
      dir,
      now: () => NOW.getTime(),
      readAgentList: () => Promise.reject(new Error('/secret/path')),
    })();
    expect(snapshot.idle).toEqual([]);
    expect(snapshot.errors.map((e) => e.source)).toEqual(['agents']);
    expect(JSON.stringify(snapshot)).not.toContain('/secret');
  });
});

describe('cache (D-4)', () => {
  it('serves files from cache while the folder mtime is unchanged and re-reads after a change', async () => {
    write('session-abc-1.json', record());
    const stamp = new Date('2026-12-12T09:00:00.000Z');
    fs.utimesSync(dir, stamp, stamp);
    const get = source();
    expect((await get()).active[0]?.activity).toBe('writing-code');

    // Datei im Ordner verändern, ohne dass sich die Änderungszeit des Ordners ändert.
    write('session-abc-1.json', record({ tool: 'Read' }));
    fs.utimesSync(dir, stamp, stamp);
    expect((await get()).active[0]?.activity).toBe('writing-code');

    const later = new Date('2026-12-12T09:30:00.000Z');
    fs.utimesSync(dir, later, later);
    expect((await get()).active[0]?.activity).toBe('reading');
  });

  it('recomputes the snapshot per request from cached files (aging)', async () => {
    write('session-abc-1.json', record({ event: 'PreToolUse' }));
    const stamp = new Date('2026-12-12T09:00:00.000Z');
    fs.utimesSync(dir, stamp, stamp);
    let now = NOW.getTime();
    const get = createLobbySource({
      dir,
      now: () => now,
      readAgentList: () => Promise.resolve({ agents: [], unreadable: 0 }),
    });
    expect((await get()).active).toHaveLength(1);
    now += 31 * 60_000;
    expect((await get()).active).toEqual([]);
  });
});

describe('lobbyEtag', () => {
  it('ignores generatedAt and changes with content', async () => {
    write('session-abc-1.json', record());
    const a = await source()();
    const b = { ...a, generatedAt: '2030-01-01T00:00:00.000Z' };
    expect(lobbyEtag(a)).toBe(lobbyEtag(b));
    expect(lobbyEtag(a)).toMatch(/^"[A-Za-z0-9_-]+"$/);
    expect(lobbyEtag({ ...a, active: [] })).not.toBe(lobbyEtag(a));
  });
});

describe('5-hour usage (ADR 0010)', () => {
  const resetsAt = Math.floor(NOW.getTime() / 1000) + 3600;
  const valid = { v: 1, fiveHourPercent: 23, resetsAt };

  it('has no usage and no error when the file is missing', async () => {
    const snapshot = await source()();
    expect(snapshot).not.toHaveProperty('usage');
    expect(snapshot.errors).toEqual([]);
  });

  it('adds a valid value to the snapshot', async () => {
    write('usage-5h.json', valid);
    expect((await source()()).usage).toEqual({
      fiveHourPercent: 23,
      resetsAt: new Date(resetsAt * 1000).toISOString(),
    });
  });

  it('drops an invalid value, logs only the category and reports no SourceError', async () => {
    write('usage-5h.json', { ...valid, fiveHourPercent: 101 });
    const logs: string[] = [];
    const get = source(logs);
    const snapshot = await get();
    expect(snapshot).not.toHaveProperty('usage');
    expect(snapshot.errors).toEqual([]);
    await get();
    expect(logs).toEqual(['source error: lobby/usage']);
  });

  it('ignores a symlink and a file over 1 KiB without error', async () => {
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify(valid));
    try {
      fs.symlinkSync(outside, path.join(dir, 'usage-5h.json'));
    } catch {
      return; // Symlinks nicht erlaubt (Windows ohne Rechte)
    }
    const snapshot = await source()();
    expect(snapshot).not.toHaveProperty('usage');
    expect(snapshot.errors).toEqual([]);
    fs.rmSync(path.join(dir, 'usage-5h.json'));
    write('usage-5h.json', JSON.stringify(valid) + ' '.repeat(1100));
    const big = await source()();
    expect(big).not.toHaveProperty('usage');
    expect(big.errors).toEqual([]);
  });

  it('lets the value expire between requests without a folder change, without logging', async () => {
    write('usage-5h.json', valid);
    const stamp = new Date('2026-12-12T09:00:00.000Z');
    fs.utimesSync(dir, stamp, stamp);
    let now = NOW.getTime();
    const logs: string[] = [];
    const get = createLobbySource({
      dir,
      now: () => now,
      readAgentList: () => Promise.resolve({ agents: [], unreadable: 0 }),
      log: (m) => logs.push(m),
    });
    expect((await get()).usage?.fiveHourPercent).toBe(23);
    now = resetsAt * 1000;
    expect(await get()).not.toHaveProperty('usage');
    expect(logs).toEqual([]);
  });

  // Unter Windows ist jeder Zugriff auf frisch angelegte Dateien langsam (Virenscanner, im CI-Lauf
  // rund 100 ms je Datei), 51 Dateien sprengen das Standard-Timeout: wie bei den D-2-Tests
  // großzügiges Timeout, die Prüfungen bleiben unverändert.
  it('does not count against the member file limits', { timeout: 60_000 }, async () => {
    write('usage-5h.json', valid);
    for (let i = 0; i < 50; i++)
      write(`session-s${String(i)}.json`, record({ sessionId: `s${String(i)}` }));
    const snapshot = await source()();
    expect(snapshot.usage).toBeDefined();
    expect(snapshot.active).toHaveLength(50);
    expect(snapshot.errors).toEqual([]);
  });
});
