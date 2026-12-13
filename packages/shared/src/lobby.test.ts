import { describe, expect, it } from 'vitest';
import type { AgentInfo, LobbyMemberRecord } from './index.js';
import {
  LOBBY_ACTIVITIES,
  LOBBY_ACTIVITY_LABELS,
  LOBBY_MAX_RECORDS,
  LOBBY_MAX_RECORD_BYTES,
  LOBBY_SNAPSHOT_VERSION,
  LOBBY_STALE_ACTIVE_MS,
  LOBBY_STALE_WAITING_MS,
  buildLobbySnapshot,
  deriveLobbyActivity,
  deriveLobbyState,
  parseLobbyMemberRecord,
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
