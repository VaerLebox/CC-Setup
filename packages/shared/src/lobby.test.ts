import { describe, expect, it } from 'vitest';
import type { AgentInfo, LobbyMemberRecord } from './index.js';
import {
  LOBBY_ACTIVITIES,
  LOBBY_ACTIVITY_LABELS,
  LOBBY_GONE_MARKER_MS,
  LOBBY_MAX_RECORDS,
  LOBBY_MAX_RECORD_BYTES,
  LOBBY_SNAPSHOT_VERSION,
  LOBBY_STALE_ACTIVE_MS,
  LOBBY_STALE_FAILED_AGENT_MS,
  LOBBY_STALE_WAITING_MS,
  LOBBY_USAGE_FILE,
  LOBBY_USAGE_MAX_AHEAD_MS,
  buildLobbySnapshot,
  deriveLobbyActivity,
  deriveLobbyState,
  parseLobbyBoard,
  parseLobbyMemberRecord,
  parseLobbyUsage,
} from './index.js';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;

function iso(offsetMs: number): string {
  return new Date(NOW.getTime() + offsetMs).toISOString();
}

function raw(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { v: 1, ts: iso(-1000), event: 'PreToolUse', sessionId: 's1', tool: 'Bash', ...extra };
}

function text(extra: Record<string, unknown> = {}): string {
  return JSON.stringify(raw(extra));
}

function rec(
  event: LobbyMemberRecord['event'],
  extra: Partial<LobbyMemberRecord> = {},
): LobbyMemberRecord {
  return { v: 1, ts: iso(-MIN), event, sessionId: 's1', ...extra };
}

function agent(name: string, color?: string): AgentInfo {
  return color === undefined ? { name, description: name } : { name, description: name, color };
}

describe('parseLobbyMemberRecord', () => {
  it('accepts a valid record and ignores unknown extra fields', () => {
    const parsed = parseLobbyMemberRecord(
      text({ agentId: 'a_1', agentType: 'plugin:x', extra: 'ignored', prompt: 'secret' }),
      NOW,
    );
    expect(parsed).toEqual({
      v: 1,
      ts: raw()['ts'],
      event: 'PreToolUse',
      sessionId: 's1',
      agentId: 'a_1',
      agentType: 'plugin:x',
      tool: 'Bash',
    });
  });

  it('rejects text that is not JSON, not an object or not a string', () => {
    expect(parseLobbyMemberRecord('{nope', NOW)).toBeNull();
    expect(parseLobbyMemberRecord('[]', NOW)).toBeNull();
    expect(parseLobbyMemberRecord('null', NOW)).toBeNull();
    expect(parseLobbyMemberRecord(42 as unknown as string, NOW)).toBeNull();
  });

  it('rejects content larger than 1 KiB (bytes, not characters)', () => {
    const big = text({ agentType: 'a'.repeat(64), pad: 'x'.repeat(LOBBY_MAX_RECORD_BYTES) });
    expect(parseLobbyMemberRecord(big, NOW)).toBeNull();
    const multibyte = text({ pad: 'ä'.repeat(500) });
    expect(new TextEncoder().encode(multibyte).length).toBeGreaterThan(LOBBY_MAX_RECORD_BYTES);
    expect(parseLobbyMemberRecord(multibyte, NOW)).toBeNull();
  });

  it('rejects a wrong version', () => {
    expect(parseLobbyMemberRecord(text({ v: 2 }), NOW)).toBeNull();
    expect(parseLobbyMemberRecord(text({ v: '1' }), NOW)).toBeNull();
  });

  it('rejects unknown events, including the deleting ones', () => {
    for (const event of ['Bogus', 'SessionEnd', 'SubagentStop', 'pretooluse', 5, {}, null]) {
      expect(parseLobbyMemberRecord(text({ event }), NOW)).toBeNull();
    }
  });

  it('rejects tool values that are not an exact hit in LOBBY_TOOLS', () => {
    const bad: unknown[] = [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      'Writes-Code',
      'bash',
      'Bash ',
      ' Bash',
      'mcp__x__<script>',
      '',
      5,
      {},
      [],
      null,
    ];
    for (const tool of bad) {
      expect(parseLobbyMemberRecord(text({ tool }), NOW), String(tool)).toBeNull();
    }
    expect(parseLobbyMemberRecord(text({ tool: 'mcp' }), NOW)?.tool).toBe('mcp');
    expect(parseLobbyMemberRecord(text({ tool: 'other' }), NOW)?.tool).toBe('other');
  });

  it('rejects commandKind and notification outside their fixed lists', () => {
    for (const value of ['__proto__', 'constructor', 'Test', 'test ', 1, {}, null]) {
      expect(
        parseLobbyMemberRecord(text({ commandKind: value }), NOW),
        JSON.stringify(value),
      ).toBeNull();
      expect(
        parseLobbyMemberRecord(text({ event: 'Notification', notification: value }), NOW),
        JSON.stringify(value),
      ).toBeNull();
    }
    expect(parseLobbyMemberRecord(text({ commandKind: 'test' }), NOW)?.commandKind).toBe('test');
    expect(
      parseLobbyMemberRecord(
        text({ event: 'Notification', tool: undefined, notification: 'idle_prompt' }),
        NOW,
      ),
    ).toBeNull();
  });

  it('rejects a Notification without a notification type', () => {
    expect(
      parseLobbyMemberRecord(text({ event: 'Notification', tool: undefined }), NOW),
    ).toBeNull();
  });

  it('rejects invalid ids and names', () => {
    const cases: Record<string, unknown>[] = [
      { sessionId: '' },
      { sessionId: 'a_b' },
      { sessionId: 'a'.repeat(65) },
      { sessionId: 5 },
      { sessionId: '../x' },
      { agentId: 'a b' },
      { agentId: 'a'.repeat(65) },
      { agentId: '' },
      { agentType: 'a b' },
      { agentType: '<script>' },
      { agentType: 'a'.repeat(65) },
      { agentType: 7 },
    ];
    for (const extra of cases) {
      expect(parseLobbyMemberRecord(text(extra), NOW), JSON.stringify(extra)).toBeNull();
    }
    expect(parseLobbyMemberRecord(raw({ sessionId: undefined }) as never, NOW)).toBeNull();
  });

  it('omits an empty agentType', () => {
    const parsed = parseLobbyMemberRecord(text({ agentType: '' }), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('agentType');
  });

  it('accepts known error kinds of StopFailure', () => {
    const ok = parseLobbyMemberRecord(text({ event: 'StopFailure', error: 'rate_limit' }), NOW);
    expect(ok?.error).toBe('rate_limit');
  });

  it.each(['__proto__', 'constructor', 'RATE_LIMIT', ' rate_limit', 3, 'made_up_code'])(
    'maps invalid error value %j to unknown without dropping the file',
    (error) => {
      const parsed = parseLobbyMemberRecord(text({ event: 'StopFailure', error }), NOW);
      expect(parsed?.error).toBe('unknown');
    },
  );

  it('rejects the reserved agent type moderator', () => {
    const raw = { event: 'PreToolUse', agentId: 'a1', agentType: 'moderator' };
    expect(parseLobbyMemberRecord(text(raw), NOW)).toBeNull();
  });

  it('rejects records older than 24 h or more than 1 min in the future', () => {
    expect(parseLobbyMemberRecord(text({ ts: iso(-24 * HOUR - 1) }), NOW)).toBeNull();
    expect(parseLobbyMemberRecord(text({ ts: iso(-24 * HOUR) }), NOW)).not.toBeNull();
    expect(parseLobbyMemberRecord(text({ ts: iso(MIN + 1) }), NOW)).toBeNull();
    expect(parseLobbyMemberRecord(text({ ts: iso(MIN) }), NOW)).not.toBeNull();
  });

  it('rejects malformed timestamps', () => {
    for (const ts of ['yesterday', '2026-12-12', 5, null, '2026-13-45T99:99:99Z', 'x'.repeat(50)]) {
      expect(parseLobbyMemberRecord(text({ ts }), NOW), String(ts)).toBeNull();
    }
  });
});

describe('deriveLobbyState', () => {
  const table: [LobbyMemberRecord, string][] = [
    [rec('SessionStart'), 'paused'],
    [rec('Stop'), 'paused'],
    [rec('Interrupt'), 'paused'],
    [rec('StopFailure'), 'paused'],
    [rec('UserPromptSubmit'), 'thinking'],
    [rec('SubagentStart'), 'thinking'],
    [rec('PostToolUse'), 'thinking'],
    [rec('PostToolUseFailure'), 'thinking'],
    [rec('PreToolUse', { tool: 'Bash' }), 'working'],
    [rec('PreToolUse'), 'working'],
    [rec('PreToolUse', { tool: 'AskUserQuestion' }), 'question'],
    [rec('Notification', { notification: 'elicitation_dialog' }), 'question'],
    [rec('Notification', { notification: 'agent_needs_input' }), 'question'],
    [rec('PermissionRequest', { tool: 'Bash' }), 'permission'],
    [rec('Notification', { notification: 'permission_prompt' }), 'permission'],
  ];
  it.each(table)('maps %j to %s', (record, state) => {
    expect(deriveLobbyState(record)).toBe(state);
  });
});

describe('deriveLobbyActivity', () => {
  const table: [string, LobbyMemberRecord, string][] = [
    ['permission', rec('PermissionRequest', { tool: 'Write' }), 'needs-you'],
    ['permission prompt', rec('Notification', { notification: 'permission_prompt' }), 'needs-you'],
    ['question', rec('PreToolUse', { tool: 'AskUserQuestion' }), 'has-question'],
    ['elicitation', rec('Notification', { notification: 'elicitation_dialog' }), 'has-question'],
    ['stop failure', rec('StopFailure', { error: 'unknown' }), 'error'],
    ['stop', rec('Stop'), 'waiting'],
    ['session start', rec('SessionStart'), 'waiting'],
    ['interrupt', rec('Interrupt'), 'waiting'],
    [
      'security type',
      rec('PreToolUse', { tool: 'Read', agentType: 'security' }),
      'analyzing-security',
    ],
    ['security thinking', rec('PostToolUse', { agentType: 'security' }), 'analyzing-security'],
    ['architect type', rec('PreToolUse', { tool: 'Bash', agentType: 'architect' }), 'designing'],
    ['security waiting wins over type', rec('Stop', { agentType: 'security' }), 'waiting'],
    [
      'security permission wins over type',
      rec('PermissionRequest', { agentType: 'security' }),
      'needs-you',
    ],
    ['test command', rec('PreToolUse', { tool: 'Bash', commandKind: 'test' }), 'testing'],
    [
      'test in PowerShell',
      rec('PreToolUse', { tool: 'PowerShell', commandKind: 'test' }),
      'testing',
    ],
    ['other command', rec('PreToolUse', { tool: 'Bash', commandKind: 'other' }), 'running-command'],
    ['command without kind', rec('PreToolUse', { tool: 'PowerShell' }), 'running-command'],
    ['Edit', rec('PreToolUse', { tool: 'Edit' }), 'writing-code'],
    ['Write', rec('PreToolUse', { tool: 'Write' }), 'writing-code'],
    ['NotebookEdit', rec('PreToolUse', { tool: 'NotebookEdit' }), 'writing-code'],
    ['Read', rec('PreToolUse', { tool: 'Read' }), 'reading'],
    ['Grep', rec('PreToolUse', { tool: 'Grep' }), 'reading'],
    ['Glob', rec('PreToolUse', { tool: 'Glob' }), 'reading'],
    ['WebSearch', rec('PreToolUse', { tool: 'WebSearch' }), 'researching'],
    ['WebFetch', rec('PreToolUse', { tool: 'WebFetch' }), 'researching'],
    ['Agent', rec('PreToolUse', { tool: 'Agent' }), 'delegating'],
    ['mcp', rec('PreToolUse', { tool: 'mcp' }), 'using-tool'],
    ['other tool', rec('PreToolUse', { tool: 'other' }), 'working'],
    ['no tool', rec('PreToolUse'), 'working'],
    ['thinking', rec('UserPromptSubmit'), 'thinking'],
    ['thinking after tool', rec('PostToolUse', { tool: 'Bash' }), 'thinking'],
  ];
  it.each(table)('%s -> %s', (_name, record, activity) => {
    expect(deriveLobbyActivity(record)).toBe(activity);
  });

  it('only returns keys of LOBBY_ACTIVITIES and every key has a label', () => {
    for (const [, record] of table) {
      expect(LOBBY_ACTIVITIES).toContain(deriveLobbyActivity(record));
    }
    for (const key of LOBBY_ACTIVITIES) {
      expect(LOBBY_ACTIVITY_LABELS[key]).toBeTruthy();
      expect(key).toMatch(/^[a-z-]{1,32}$/);
    }
  });
});

describe('buildLobbySnapshot waiting-for-agents', () => {
  const moderator = (): LobbyMemberRecord => rec('Stop');
  const sub = (id: string, type: string, extra: Partial<LobbyMemberRecord> = {}) =>
    rec('PreToolUse', { agentId: id, agentType: type, tool: 'Read', ...extra });
  const modOf = (records: LobbyMemberRecord[]) =>
    buildLobbySnapshot(records, [], NOW).active.find((m) => m.role === 'moderator');

  it('lists running sub-agents of the same session, deduplicated', () => {
    const m = modOf([moderator(), sub('a1', 'frontend'), sub('a2', 'frontend'), sub('a3', 'qa')]);
    expect(m?.activity).toBe('waiting-for-agents');
    expect(m?.state).toBe('paused');
    expect(m?.waitingFor).toEqual(['frontend', 'qa']);
  });

  it('ignores sub-agents of another session', () => {
    const m = modOf([
      moderator(),
      sub('a1', 'frontend', { sessionId: 's2' }),
      rec('Stop', { sessionId: 's2' }),
    ]);
    expect(m?.activity).toBe('waiting');
    expect(m?.waitingFor).toBeUndefined();
  });

  it('ignores stale sub-agents', () => {
    const m = modOf([
      moderator(),
      sub('a1', 'frontend', { ts: iso(-LOBBY_STALE_ACTIVE_MS - MIN) }),
    ]);
    expect(m?.activity).toBe('waiting');
  });

  it('keeps waiting without sub-agents and leaves permission/question/error alone', () => {
    expect(modOf([moderator()])?.activity).toBe('waiting');
    expect(modOf([rec('PermissionRequest'), sub('a1', 'qa')])?.activity).toBe('needs-you');
    expect(modOf([rec('PreToolUse', { tool: 'AskUserQuestion' }), sub('a1', 'qa')])?.activity).toBe(
      'has-question',
    );
    expect(modOf([rec('StopFailure'), sub('a1', 'qa')])?.activity).toBe('error');
  });

  it('does not change a working moderator or sub-agents', () => {
    const snap = buildLobbySnapshot(
      [rec('PreToolUse', { tool: 'Edit' }), sub('a1', 'qa')],
      [],
      NOW,
    );
    expect(snap.active.every((m) => m.waitingFor === undefined)).toBe(true);
  });

  it('limits the names to 5', () => {
    const records = [moderator()];
    for (let i = 0; i < 8; i += 1) records.push(sub(`a${String(i)}`, `t${String(i)}`));
    expect(modOf(records)?.waitingFor).toHaveLength(5);
  });
});

describe('buildLobbySnapshot', () => {
  it('builds members from records with key, role and name', () => {
    const snap = buildLobbySnapshot(
      [
        rec('PreToolUse', { tool: 'Edit' }),
        rec('PostToolUse', { agentId: 'a1', agentType: 'backend' }),
      ],
      [agent('backend')],
      NOW,
    );
    expect(snap.version).toBe(LOBBY_SNAPSHOT_VERSION);
    expect(snap.generatedAt).toBe(NOW.toISOString());
    expect(snap.errors).toEqual([]);
    expect(snap.active.map((m) => [m.key, m.role, m.agentName, m.state, m.activity])).toEqual([
      ['session:s1', 'moderator', 'moderator', 'working', 'writing-code'],
      ['agent:a1', 'subagent', 'backend', 'thinking', 'thinking'],
    ]);
    expect(snap.active[0]?.since).toBe(iso(-MIN));
  });

  it('numbers members of the same agent type as instance 1, 2, ...', () => {
    const records = [
      rec('SessionStart'),
      rec('PostToolUse', { agentId: 'a1', agentType: 'n8n', ts: iso(-3 * MIN) }),
      rec('PostToolUse', { agentId: 'a2', agentType: 'n8n', ts: iso(-2 * MIN) }),
      rec('PostToolUse', { agentId: 'a3', agentType: 'backend', ts: iso(-2 * MIN) }),
    ];
    const snap = buildLobbySnapshot(records, [], NOW);
    const n8n = snap.active.filter((m) => m.agentName === 'n8n');
    expect(n8n.map((m) => [m.key, m.instance])).toEqual([
      ['agent:a1', 1],
      ['agent:a2', 2],
    ]);
    expect(snap.active.find((m) => m.agentName === 'backend')?.instance).toBe(1);
  });

  it('handles 25 parallel agents of one type', () => {
    const records = [rec('SessionStart')];
    for (let i = 0; i < 25; i += 1) {
      records.push(rec('PreToolUse', { agentId: `a${String(i)}`, agentType: 'qa', tool: 'Read' }));
    }
    const snap = buildLobbySnapshot(records, [], NOW);
    expect(snap.active).toHaveLength(26);
    const instances = snap.active.filter((m) => m.agentName === 'qa').map((m) => m.instance);
    expect(new Set(instances).size).toBe(25);
    expect(Math.max(...instances)).toBe(25);
  });

  it('removes working and thinking members after 30 min', () => {
    const at = (ms: number, event: LobbyMemberRecord['event']): LobbyMemberRecord =>
      rec(event, { ts: iso(-ms) });
    for (const event of ['PreToolUse', 'PostToolUse'] as const) {
      expect(buildLobbySnapshot([at(LOBBY_STALE_ACTIVE_MS, event)], [], NOW).active).toHaveLength(
        1,
      );
      expect(buildLobbySnapshot([at(LOBBY_STALE_ACTIVE_MS + 1, event)], [], NOW).active).toEqual(
        [],
      );
    }
  });

  it('removes a failed subagent (StopFailure) after 2 min, keeps it before', () => {
    const main = rec('Stop');
    const failed = (ms: number): LobbyMemberRecord =>
      rec('StopFailure', { agentId: 'a1', agentType: 'qa', error: 'rate_limit', ts: iso(-ms) });
    expect(LOBBY_STALE_FAILED_AGENT_MS).toBe(2 * MIN);
    const shown = buildLobbySnapshot([main, failed(MIN)], [], NOW).active;
    expect(shown.find((m) => m.key === 'agent:a1')?.activity).toBe('error');
    expect(buildLobbySnapshot([main, failed(3 * MIN)], [], NOW).active.map((m) => m.key)).toEqual([
      'session:s1',
    ]);
  });

  it('keeps a moderator with StopFailure up to the normal waiting limit', () => {
    const at = (ms: number): LobbyMemberRecord =>
      rec('StopFailure', { error: 'rate_limit', ts: iso(-ms) });
    expect(buildLobbySnapshot([at(3 * MIN)], [], NOW).active).toHaveLength(1);
    expect(buildLobbySnapshot([at(LOBBY_STALE_WAITING_MS)], [], NOW).active).toHaveLength(1);
    expect(buildLobbySnapshot([at(LOBBY_STALE_WAITING_MS + 1)], [], NOW).active).toEqual([]);
  });

  it('does not list an expired failed subagent in waitingFor', () => {
    const main = rec('Stop');
    const working = rec('PreToolUse', { agentId: 'a2', agentType: 'frontend', tool: 'Read' });
    const failed = (ms: number): LobbyMemberRecord =>
      rec('StopFailure', { agentId: 'a1', agentType: 'qa', error: 'rate_limit', ts: iso(-ms) });
    const mod = (records: LobbyMemberRecord[]) =>
      buildLobbySnapshot(records, [], NOW).active.find((m) => m.key === 'session:s1');
    expect(mod([main, working, failed(3 * MIN)])?.waitingFor).toEqual(['frontend']);
  });

  it('removes permission, question and paused members after 4 h', () => {
    const records: [LobbyMemberRecord['event'], Partial<LobbyMemberRecord>][] = [
      ['PermissionRequest', {}],
      ['PreToolUse', { tool: 'AskUserQuestion' }],
      ['Stop', {}],
    ];
    for (const [event, extra] of records) {
      const fresh = rec(event, { ...extra, ts: iso(-LOBBY_STALE_WAITING_MS) });
      const old = rec(event, { ...extra, ts: iso(-LOBBY_STALE_WAITING_MS - 1) });
      expect(buildLobbySnapshot([fresh], [], NOW).active).toHaveLength(1);
      expect(buildLobbySnapshot([old], [], NOW).active).toEqual([]);
    }
  });

  it('ignores records too far in the future', () => {
    expect(buildLobbySnapshot([rec('Stop', { ts: iso(2 * MIN) })], [], NOW).active).toEqual([]);
  });

  it('hides subagents without a valid main session', () => {
    const sub = rec('PostToolUse', { agentId: 'a1', agentType: 'backend' });
    expect(buildLobbySnapshot([sub], [], NOW).active).toEqual([]);
    const staleMain = rec('Stop', { ts: iso(-5 * HOUR) });
    expect(buildLobbySnapshot([staleMain, sub], [], NOW).active).toEqual([]);
    const otherMain = rec('Stop', { sessionId: 's2' });
    expect(buildLobbySnapshot([otherMain, sub], [], NOW).active.map((m) => m.key)).toEqual([
      'session:s2',
    ]);
    const main = rec('Stop');
    expect(buildLobbySnapshot([main, sub], [], NOW).active).toHaveLength(2);
  });

  it('keeps only the newest record per member', () => {
    const older = rec('Stop', { ts: iso(-10 * MIN) });
    const newer = rec('PreToolUse', { tool: 'Read', ts: iso(-MIN) });
    for (const records of [
      [older, newer],
      [newer, older],
    ]) {
      const snap = buildLobbySnapshot(records, [], NOW);
      expect(snap.active.map((m) => m.state)).toEqual(['working']);
    }
  });

  it('shows idle agents and treats the moderator as busy while a session runs', () => {
    const agents = [agent('moderator', 'blue'), agent('backend', 'green'), agent('qa')];
    const none = buildLobbySnapshot([], agents, NOW);
    expect(none.idle).toEqual([
      { name: 'moderator', color: 'blue' },
      { name: 'backend', color: 'green' },
      { name: 'qa' },
    ]);
    const some = buildLobbySnapshot(
      [rec('SessionStart'), rec('PostToolUse', { agentId: 'a1', agentType: 'backend' })],
      agents,
      NOW,
    );
    expect(some.idle).toEqual([{ name: 'qa' }]);
  });

  it('shows unknown and empty agent types', () => {
    const snap = buildLobbySnapshot(
      [
        rec('Stop'),
        rec('PostToolUse', { agentId: 'a1', agentType: 'plugin:x' }),
        rec('Stop', { agentId: 'a2' }),
      ],
      [agent('backend')],
      NOW,
    );
    expect(snap.active.map((m) => m.agentName).sort()).toEqual(['agent', 'moderator', 'plugin:x']);
    expect(snap.idle.map((a) => a.name)).toEqual(['backend']);
  });

  it('sorts active members by state, then by since', () => {
    const records = [
      rec('SessionStart'),
      rec('Stop', { agentId: 'p1', ts: iso(-9 * MIN) }),
      rec('PostToolUse', { agentId: 't1', ts: iso(-8 * MIN) }),
      rec('PreToolUse', { agentId: 'w2', tool: 'Read', ts: iso(-2 * MIN) }),
      rec('PreToolUse', { agentId: 'w1', tool: 'Read', ts: iso(-7 * MIN) }),
      rec('PreToolUse', { agentId: 'q1', tool: 'AskUserQuestion', ts: iso(-6 * MIN) }),
      rec('PermissionRequest', { agentId: 'x1', tool: 'Bash', ts: iso(-5 * MIN) }),
    ];
    const keys = buildLobbySnapshot(records, [], NOW).active.map((m) => m.key);
    expect(keys).toEqual([
      'agent:x1',
      'agent:q1',
      'agent:w1',
      'agent:w2',
      'agent:t1',
      'agent:p1',
      'session:s1',
    ]);
  });

  it('shows permission when only Notification permission_prompt arrived', () => {
    const snap = buildLobbySnapshot(
      [rec('Notification', { notification: 'permission_prompt' })],
      [],
      NOW,
    );
    expect(snap.active[0]).toMatchObject({ state: 'permission', activity: 'needs-you' });
  });

  it('limits 500 records to 50 members and reports a SourceError', () => {
    const records: LobbyMemberRecord[] = [];
    for (let i = 0; i < 500; i += 1) {
      records.push(rec('PostToolUse', { sessionId: `s${String(i)}`, ts: iso(-MIN - i * 1000) }));
    }
    const snap = buildLobbySnapshot(records, [], NOW);
    expect(snap.active).toHaveLength(LOBBY_MAX_RECORDS);
    expect(snap.errors).toHaveLength(1);
    expect(snap.errors[0]?.source).toBe('activity');
    expect(snap.errors[0]?.message).not.toMatch(/\d{3}/);
  });

  it('never puts tool names or free text into the snapshot', () => {
    const parsed = parseLobbyMemberRecord(text({ tool: 'mcp__x__<script>', agentType: 'qa' }), NOW);
    expect(parsed).toBeNull();
    const snap = buildLobbySnapshot([rec('PreToolUse', { tool: 'mcp' })], [], NOW);
    expect(JSON.stringify(snap)).not.toMatch(/mcp|script/);
  });

  it('reports no errors for a normal number of members', () => {
    expect(buildLobbySnapshot([rec('Stop')], [], NOW).errors).toEqual([]);
  });
});

describe('ADR 0009: markers, waitingOn, needsUser, tombstones', () => {
  const board = (sessionId = 's1', entries = [{ id: 'q1', text: 'Frage', ts: iso(-2 * MIN) }]) =>
    ({ v: 1, sessionId, entries }) as const;
  const withBoard = (records: LobbyMemberRecord[], boards = [board()]) =>
    buildLobbySnapshot(records, [], NOW, null, boards);
  const moderator = (r: LobbyMemberRecord) =>
    withBoard([r]).active.find((m) => m.role === 'moderator');

  describe('parseLobbyMemberRecord', () => {
    const bad = (extra: Record<string, unknown>) => parseLobbyMemberRecord(text(extra), NOW);
    it('keeps old files valid and accepts the new fields', () => {
      expect(bad({})).not.toBeNull();
      expect(bad({ event: 'Stop', tool: undefined, waitingOn: 'checks' })?.waitingOn).toBe(
        'checks',
      );
      const gone = bad({ event: 'SubagentStop', agentId: 'a1', marker: 'agent-gone' });
      expect(gone?.event).toBe('SubagentStop');
    });
    it('rejects SubagentStop without the tombstone marker', () => {
      expect(bad({ event: 'SubagentStop', agentId: 'a1' })).toBeNull();
    });
    it('rejects agent-gone without agentId or on another event', () => {
      expect(bad({ event: 'SubagentStop', marker: 'agent-gone' })).toBeNull();
      expect(bad({ event: 'Stop', agentId: 'a1', marker: 'agent-gone' })).toBeNull();
    });
    it('rejects the removed needs-user marker', () => {
      expect(bad({ event: 'Stop', marker: 'needs-user' })).toBeNull();
    });
    it('rejects waitingOn on another event or with an unknown value', () => {
      expect(bad({ event: 'PreToolUse', waitingOn: 'checks' })).toBeNull();
      expect(bad({ event: 'Stop', waitingOn: 'everything' })).toBeNull();
      expect(bad({ event: 'Stop', marker: 'other' })).toBeNull();
    });
  });

  describe('needsUser is decoupled from the activity text', () => {
    it('PreToolUse Bash with an open question: needsUser and running-command', () => {
      const m = moderator(rec('PreToolUse', { tool: 'Bash' }));
      expect(m).toMatchObject({ needsUser: true, activity: 'running-command' });
    });
    it('running agent frontend: needsUser wins over waiting-for-agents', () => {
      const records = [
        rec('Stop'),
        rec('PreToolUse', { agentId: 'a1', agentType: 'frontend', tool: 'Edit' }),
      ];
      const m = withBoard(records).active.find((x) => x.role === 'moderator');
      expect(m).toMatchObject({
        needsUser: true,
        activity: 'waiting',
      });
      expect(m?.waitingFor).toBeUndefined();
    });
    it('Stop without anything running: needsUser and waiting', () => {
      expect(moderator(rec('Stop'))).toMatchObject({ needsUser: true, activity: 'waiting' });
    });
    it('Stop with waitingOn checks: needsUser wins, shown as waiting', () => {
      const m = moderator(rec('Stop', { waitingOn: 'checks' }));
      expect(m).toMatchObject({ needsUser: true, state: 'paused', activity: 'waiting' });
    });
    it('Stop with waitingOn agents but nothing running falls back to waiting', () => {
      expect(moderator(rec('Stop', { waitingOn: 'agents' }))?.activity).toBe('waiting');
    });
    it('Stop with waitingOn checks and a running agent shows waiting-for-agents', () => {
      const records = [
        rec('Stop', { waitingOn: 'checks' }),
        rec('PreToolUse', { agentId: 'a1', agentType: 'qa', tool: 'Read' }),
      ];
      const m = buildLobbySnapshot(records, [], NOW).active.find((x) => x.role === 'moderator');
      expect(m?.activity).toBe('waiting-for-agents');
      expect(m?.needsUser).toBeUndefined();
    });
    it('PermissionRequest: needsUser and permission', () => {
      const m = moderator(rec('PermissionRequest', { tool: 'Edit' }));
      expect(m).toMatchObject({ needsUser: true, state: 'permission', activity: 'needs-you' });
    });
    it('StopFailure: needsUser and error', () => {
      const m = moderator(rec('StopFailure', { error: 'rate_limit' }));
      expect(m).toMatchObject({ needsUser: true, activity: 'error' });
    });
    it('never sets needsUser without a board entry or for subagents', () => {
      const none = buildLobbySnapshot([rec('Stop')], [], NOW).active[0];
      expect(none).not.toHaveProperty('needsUser');
      expect(none).not.toHaveProperty('questionIds');
      const records = [rec('Stop'), rec('PreToolUse', { agentId: 'a1', agentType: 'x' })];
      const sub = withBoard(records).active.find((m) => m.role === 'subagent');
      expect(sub).not.toHaveProperty('needsUser');
    });
    it('a Stop alone no longer raises the alarm (no board)', () => {
      expect(buildLobbySnapshot([rec('Stop')], [], NOW).active[0]).toMatchObject({
        activity: 'waiting',
      });
    });
  });

  describe('question board', () => {
    it('sets needsUser and questionIds exactly when the board has an entry', () => {
      const entries = [
        { id: 'q1', text: 'a', ts: iso(-MIN) },
        { id: 'q2', text: 'b', ts: iso(-MIN) },
      ];
      const m = withBoard([rec('Stop')], [board('s1', entries)]).active[0];
      expect(m).toMatchObject({ needsUser: true, questionIds: ['q1', 'q2'] });
      expect(withBoard([rec('Stop')], [board('s1', [])]).active[0]).not.toHaveProperty('needsUser');
    });
    it('ignores a board without a live session', () => {
      expect(withBoard([]).active).toEqual([]);
    });
    it('ignores entries older than LOBBY_STALE_WAITING_MS, keeps newer ones', () => {
      const entries = [
        { id: 'old', text: 'a', ts: iso(-LOBBY_STALE_WAITING_MS - MIN) },
        { id: 'new', text: 'b', ts: iso(-MIN) },
      ];
      const m = withBoard([rec('Stop')], [board('s1', entries)]).active[0];
      expect(m?.questionIds).toEqual(['new']);
      const onlyOld = withBoard([rec('Stop')], [board('s1', entries.slice(0, 1))]).active[0];
      expect(onlyOld).not.toHaveProperty('needsUser');
    });
    it('keeps two moderator sessions apart', () => {
      const active = withBoard([rec('Stop'), rec('Stop', { sessionId: 's2' })]).active;
      expect(active.find((m) => m.key === 'session:s1')?.needsUser).toBe(true);
      expect(active.find((m) => m.key === 'session:s2')).not.toHaveProperty('needsUser');
    });
  });

  describe('parseLobbyBoard', () => {
    const file = (extra: Record<string, unknown> = {}) =>
      JSON.stringify({
        v: 1,
        sessionId: 's1',
        entries: [{ id: 'q1', text: 'Soll ich mergen?', ts: iso(-MIN) }],
        ...extra,
      });
    it('accepts a valid board', () => {
      expect(parseLobbyBoard(file())?.entries).toHaveLength(1);
    });
    it('accepts an empty entry list', () => {
      expect(parseLobbyBoard(file({ entries: [] }))?.entries).toEqual([]);
    });
    it.each([
      ['not JSON', '{nope'],
      ['wrong version', file({ v: 2 })],
      ['bad session id', file({ sessionId: '../x' })],
      ['entries not an array', file({ entries: {} })],
      [
        'more than 5 entries',
        file({
          entries: Array.from({ length: 6 }, (_, i) => ({
            id: `q${String(i)}`,
            text: 'x',
            ts: iso(-MIN),
          })),
        }),
      ],
      ['bad id', file({ entries: [{ id: 'a b', text: 'x', ts: iso(-MIN) }] })],
      ['id too long', file({ entries: [{ id: 'a'.repeat(25), text: 'x', ts: iso(-MIN) }] })],
      ['text with newline', file({ entries: [{ id: 'q', text: 'a\nb', ts: iso(-MIN) }] })],
      ['text with angle brackets', file({ entries: [{ id: 'q', text: '<b>', ts: iso(-MIN) }] })],
      ['text too long', file({ entries: [{ id: 'q', text: 'x'.repeat(61), ts: iso(-MIN) }] })],
      ['bad timestamp', file({ entries: [{ id: 'q', text: 'x', ts: 'gestern' }] })],
      [
        'duplicate ids',
        file({
          entries: [
            { id: 'q', text: 'x', ts: iso(-MIN) },
            { id: 'q', text: 'y', ts: iso(-MIN) },
          ],
        }),
      ],
      ['over 1 KiB', file({ pad: 'x'.repeat(LOBBY_MAX_RECORD_BYTES) })],
    ])('rejects %s', (_name, input) => {
      expect(parseLobbyBoard(input)).toBeNull();
    });
  });

  describe('tombstones', () => {
    const gone = (extra: Partial<LobbyMemberRecord> = {}): LobbyMemberRecord =>
      rec('SubagentStop', { agentId: 'a1', marker: 'agent-gone', ts: iso(-3 * MIN), ...extra });
    const worker = (ts: number): LobbyMemberRecord =>
      rec('PostToolUse', { agentId: 'a1', agentType: 'qa', tool: 'Read', ts: iso(ts) });
    it('hides an agent with a tombstone even if its record is newer', () => {
      const snap = buildLobbySnapshot([rec('Stop'), gone(), worker(-MIN)], [], NOW);
      expect(snap.active.map((m) => m.key)).toEqual(['session:s1']);
    });
    it('hides it with identical timestamps and with a tombstone slightly in the future', () => {
      const same = buildLobbySnapshot(
        [rec('Stop'), gone({ ts: iso(-MIN) }), worker(-MIN)],
        [],
        NOW,
      );
      expect(same.active).toHaveLength(1);
      const future = buildLobbySnapshot(
        [rec('Stop'), gone({ ts: iso(30_000) }), worker(-MIN)],
        [],
        NOW,
      );
      expect(future.active).toHaveLength(1);
    });
    it('does not count a tombstoned agent for waiting-for-agents', () => {
      const snap = buildLobbySnapshot([rec('Stop'), gone(), worker(-MIN)], [], NOW);
      expect(snap.active[0]?.activity).toBe('waiting');
    });
    it('leaves other agents alone', () => {
      const other = rec('PreToolUse', { agentId: 'a2', agentType: 'qa', tool: 'Read' });
      const snap = buildLobbySnapshot([rec('Stop'), gone(), other], [], NOW);
      expect(snap.active.map((m) => m.key).sort()).toEqual(['agent:a2', 'session:s1']);
    });
  });

  it('has the label for waiting-for-checks and a 10 minute tombstone limit', () => {
    expect(LOBBY_ACTIVITY_LABELS['waiting-for-checks']).toBe('wartet auf GitHub-Prüfungen');
    expect(LOBBY_GONE_MARKER_MS).toBe(10 * MIN);
  });
});

describe('parseLobbyUsage (ADR 0010)', () => {
  const resets = Math.floor((NOW.getTime() + HOUR) / 1000);
  const usage = (extra: Record<string, unknown> = {}): string =>
    JSON.stringify({ v: 1, fiveHourPercent: 23, resetsAt: resets, ...extra });

  it('accepts a valid record and the limits 0 and 100', () => {
    expect(parseLobbyUsage(usage(), NOW)).toEqual({ v: 1, fiveHourPercent: 23, resetsAt: resets });
    expect(parseLobbyUsage(usage({ fiveHourPercent: 0 }), NOW)?.fiveHourPercent).toBe(0);
    expect(parseLobbyUsage(usage({ fiveHourPercent: 100 }), NOW)?.fiveHourPercent).toBe(100);
  });

  it('rejects invalid percentages, extra fields, wrong version and broken JSON', () => {
    for (const bad of [101, -1, 23.5, 'x', null]) {
      expect(parseLobbyUsage(usage({ fiveHourPercent: bad }), NOW), String(bad)).toBeNull();
    }
    expect(parseLobbyUsage('{"v":1,"fiveHourPercent":NaN,"resetsAt":1}', NOW)).toBeNull();
    expect(parseLobbyUsage(usage({ extra: 1 }), NOW)).toBeNull();
    expect(parseLobbyUsage(usage({ v: 2 }), NOW)).toBeNull();
    expect(parseLobbyUsage(usage({ resetsAt: 1.5 }), NOW)).toBeNull();
    expect(parseLobbyUsage(usage({ resetsAt: '1' }), NOW)).toBeNull();
    expect(parseLobbyUsage('{nope', NOW)).toBeNull();
    expect(parseLobbyUsage('[]', NOW)).toBeNull();
    expect(parseLobbyUsage(`${usage()}${' '.repeat(LOBBY_MAX_RECORD_BYTES)}`, NOW)).toBeNull();
  });

  it('rejects stale values (resetsAt equal to now) and implausibly far ones', () => {
    const nowSec = NOW.getTime() / 1000;
    expect(parseLobbyUsage(usage({ resetsAt: nowSec }), NOW)).toBeNull();
    expect(parseLobbyUsage(usage({ resetsAt: nowSec + 1 }), NOW)).not.toBeNull();
    const max = nowSec + LOBBY_USAGE_MAX_AHEAD_MS / 1000;
    expect(parseLobbyUsage(usage({ resetsAt: max }), NOW)).not.toBeNull();
    expect(parseLobbyUsage(usage({ resetsAt: max + 1 }), NOW)).toBeNull();
  });
});

describe('buildLobbySnapshot usage (ADR 0010)', () => {
  const resets = Math.floor((NOW.getTime() + HOUR) / 1000);
  const record = { v: 1, fiveHourPercent: 23, resetsAt: resets } as const;

  it('sets usage with an ISO reset time only while the value is current', () => {
    const snap = buildLobbySnapshot([], [], NOW, record);
    expect(snap.usage).toEqual({
      fiveHourPercent: 23,
      resetsAt: new Date(resets * 1000).toISOString(),
    });
    const later = new Date(resets * 1000);
    expect(buildLobbySnapshot([], [], later, record)).not.toHaveProperty('usage');
  });

  it('omits the field without a value and keeps old calls unchanged', () => {
    expect(buildLobbySnapshot([], [], NOW)).not.toHaveProperty('usage');
    expect(buildLobbySnapshot([], [], NOW, null)).not.toHaveProperty('usage');
    expect(buildLobbySnapshot([], [], NOW, undefined)).toEqual(buildLobbySnapshot([], [], NOW));
  });

  it('keeps the snapshot version at 1', () => {
    expect(LOBBY_SNAPSHOT_VERSION).toBe(1);
    expect(LOBBY_USAGE_FILE).toBe('usage-5h.json');
  });
});
