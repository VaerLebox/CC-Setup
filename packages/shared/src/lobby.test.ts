import { describe, expect, it } from 'vitest';
import type { AgentInfo, LobbyEvent, LobbyMember } from './index.js';
import {
  LOBBY_EVENT_VERSION,
  LOBBY_HOOK_EVENTS,
  LOBBY_SNAPSHOT_VERSION,
  LOBBY_STALE_ACTIVE_MS,
  LOBBY_STALE_WAITING_MS,
  buildLobbySnapshot,
  parseLobbyEvent,
} from './index.js';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const MIN = 60_000;

function iso(offsetMs: number): string {
  return new Date(NOW.getTime() + offsetMs).toISOString();
}

function line(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    v: 1,
    ts: iso(-1000),
    event: 'PreToolUse',
    sessionId: 's1',
    tool: 'Bash',
    ...extra,
  });
}

let tick = 0;
function ev(
  event: LobbyEvent['event'],
  extra: Partial<LobbyEvent> = {},
  ageMs = 10 * MIN,
): LobbyEvent {
  tick += 1;
  return { v: 1, ts: iso(-ageMs + tick), event, sessionId: 's1', ...extra };
}

const agents: AgentInfo[] = [
  { name: 'moderator', description: '', color: 'purple' },
  { name: 'backend', description: '', color: 'blue' },
  { name: 'frontend', description: '' },
];

function snap(events: LobbyEvent[], list: AgentInfo[] = agents) {
  return buildLobbySnapshot(events, list, NOW);
}

describe('types and constants', () => {
  it('exposes version constants and hook events', () => {
    expect(LOBBY_EVENT_VERSION).toBe(1);
    expect(LOBBY_SNAPSHOT_VERSION).toBe(1);
    expect(LOBBY_HOOK_EVENTS).toContain('PermissionRequest');
    expect(LOBBY_STALE_ACTIVE_MS).toBe(30 * MIN);
    expect(LOBBY_STALE_WAITING_MS).toBe(240 * MIN);
  });
});

describe('parseLobbyEvent', () => {
  it('accepts a valid line and ignores unknown extra fields', () => {
    const parsed = parseLobbyEvent(line({ extra: 'x', prompt: 'secret' }), NOW);
    expect(parsed).toEqual({
      v: 1,
      ts: iso(-1000),
      event: 'PreToolUse',
      sessionId: 's1',
      tool: 'Bash',
    });
  });

  it('keeps optional fields and drops empty agentType', () => {
    const parsed = parseLobbyEvent(
      line({
        agentId: 'a_1',
        agentType: '',
        notification: 'permission_prompt',
        error: 'rate_limit',
        task: { agentType: 'plugin:x', description: 'Do it' },
      }),
      NOW,
    );
    expect(parsed?.agentId).toBe('a_1');
    expect(parsed).not.toHaveProperty('agentType');
    expect(parsed?.notification).toBe('permission_prompt');
    expect(parsed?.error).toBe('rate_limit');
    expect(parsed?.task).toEqual({ agentType: 'plugin:x', description: 'Do it' });
  });

  it('drops unknown notification types and malformed error values', () => {
    const parsed = parseLobbyEvent(line({ notification: 'weird', error: 'Bad Value!' }), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('notification');
    expect(parsed).not.toHaveProperty('error');
  });

  it.each([
    ['no JSON', 'not json'],
    ['array', '[]'],
    ['null', 'null'],
    ['wrong version', line({ v: 2 })],
    ['unknown event', line({ event: 'Nope' })],
    ['non-string event', line({ event: 7 })],
    ['bad session id', line({ sessionId: 'a b' })],
    ['empty session id', line({ sessionId: '' })],
    ['session id too long', line({ sessionId: 'a'.repeat(65) })],
    ['bad agent id', line({ agentId: '../x' })],
    ['bad agent type', line({ agentType: 'a b' })],
    ['bad tool', line({ tool: 'x'.repeat(97) })],
    ['bad ts format', line({ ts: '2026-12-12' })],
    ['non-string ts', line({ ts: 5 })],
    ['task not object', line({ task: 'x' })],
    ['task agentType bad', line({ task: { agentType: 'a b', description: 'x' } })],
    ['task description missing', line({ task: { agentType: 'a' } })],
    ['task description blank', line({ task: { agentType: 'a', description: '  ' } })],
  ])('rejects %s', (_name, input) => {
    expect(parseLobbyEvent(input, NOW)).toBeNull();
  });

  it('rejects lines longer than 1 KiB (bytes, not characters)', () => {
    expect(parseLobbyEvent(line({ pad: 'x'.repeat(1100) }), NOW)).toBeNull();
    const multibyte = line({ pad: 'ä'.repeat(500) });
    expect(multibyte.length).toBeLessThan(1024);
    expect(parseLobbyEvent(multibyte, NOW)).toBeNull();
  });

  it('rejects events older than 24 h or more than 1 min in the future', () => {
    expect(parseLobbyEvent(line({ ts: iso(-24 * 60 * MIN - 1) }), NOW)).toBeNull();
    expect(parseLobbyEvent(line({ ts: iso(-24 * 60 * MIN + 1000) }), NOW)).not.toBeNull();
    expect(parseLobbyEvent(line({ ts: iso(MIN + 1) }), NOW)).toBeNull();
    expect(parseLobbyEvent(line({ ts: iso(MIN) }), NOW)).not.toBeNull();
  });

  const task = (description: string) => line({ task: { agentType: 'backend', description } });

  it('limits task.description to 80 codepoints', () => {
    expect(parseLobbyEvent(task('a'.repeat(80)), NOW)).not.toBeNull();
    expect(parseLobbyEvent(task('a'.repeat(81)), NOW)).toBeNull();
    // 80 Emoji = 160 UTF-16 units, but only 80 codepoints
    expect(parseLobbyEvent(task('😀'.repeat(80)), NOW)).not.toBeNull();
    expect(parseLobbyEvent(task('😀'.repeat(81)), NOW)).toBeNull();
  });

  it.each([
    ['C0 newline', 'a\nb'],
    ['C0 tab', 'a\tb'],
    ['NUL', 'a\u0000b'],
    ['C1', 'a\u0085b'],
    ['DEL', 'a\u007fb'],
    ['bidi override', 'a‮b'],
    ['bidi mark', 'a‏b'],
    ['bidi isolate', 'a⁦b'],
    ['zero width space', 'a​b'],
    ['zero width joiner', 'a‍b'],
    ['BOM', 'a﻿b'],
    ['line separator', 'a b'],
    ['paragraph separator', 'a b'],
    ['lone surrogate', 'a\ud800b'],
  ])('rejects task.description with %s', (_name, text) => {
    expect(parseLobbyEvent(task(text), NOW)).toBeNull();
  });
});

describe('buildLobbySnapshot state table', () => {
  it('returns an empty active list and all agents idle without events', () => {
    const s = snap([]);
    expect(s.version).toBe(1);
    expect(s.generatedAt).toBe(NOW.toISOString());
    expect(s.active).toEqual([]);
    expect(s.idle).toEqual([
      { name: 'moderator', color: 'purple' },
      { name: 'backend', color: 'blue' },
      { name: 'frontend' },
    ]);
    expect(s.errors).toEqual([]);
  });

  const only = (events: LobbyEvent[]): LobbyMember => {
    const first = snap(events).active[0];
    if (!first) throw new Error('expected a member');
    return first;
  };

  it('SessionStart -> paused', () => {
    expect(only([ev('SessionStart')])).toMatchObject({
      state: 'paused',
      activity: 'wartet auf dich',
    });
  });
  it('UserPromptSubmit -> thinking', () => {
    expect(only([ev('UserPromptSubmit')])).toMatchObject({
      state: 'thinking',
      activity: 'denkt nach',
    });
  });
  it('PreToolUse -> working with fixed tool text', () => {
    expect(only([ev('PreToolUse', { tool: 'Bash' })])).toMatchObject({
      state: 'working',
      activity: 'führt Befehl aus',
    });
  });
  it.each([
    ['Edit', 'schreibt Code'],
    ['Write', 'schreibt Code'],
    ['NotebookEdit', 'schreibt Code'],
    ['Read', 'liest Code'],
    ['Grep', 'liest Code'],
    ['Glob', 'liest Code'],
    ['WebSearch', 'recherchiert'],
    ['WebFetch', 'recherchiert'],
    ['PowerShell', 'führt Befehl aus'],
    ['mcp__x__y', 'nutzt Werkzeug'],
    ['Whatever', 'arbeitet'],
    ['constructor', 'arbeitet'],
  ])('tool %s -> %s', (tool, text) => {
    expect(only([ev('PreToolUse', { tool })]).activity).toBe(text);
  });
  it('PreToolUse for Agent names the target; falls back without a task', () => {
    const withTask = ev('PreToolUse', {
      tool: 'Agent',
      task: { agentType: 'backend', description: 'Build it' },
    });
    expect(only([withTask]).activity).toBe('beauftragt backend');
    expect(only([ev('PreToolUse', { tool: 'Agent' })]).activity).toBe('beauftragt einen Agenten');
  });
  it('PreToolUse AskUserQuestion -> question', () => {
    expect(only([ev('PreToolUse', { tool: 'AskUserQuestion' })])).toMatchObject({
      state: 'question',
      activity: 'hat eine Rückfrage',
    });
  });
  it('PostToolUse and PostToolUseFailure -> thinking', () => {
    for (const name of ['PostToolUse', 'PostToolUseFailure'] as const) {
      expect(only([ev('PreToolUse'), ev(name)])).toMatchObject({ state: 'thinking' });
    }
  });
  it('PermissionRequest -> permission with category', () => {
    expect(only([ev('PermissionRequest', { tool: 'Bash' })])).toMatchObject({
      state: 'permission',
      activity: 'braucht Erlaubnis: Befehl',
    });
    expect(only([ev('PermissionRequest', { tool: 'mcp__a__b' })]).activity).toBe(
      'braucht Erlaubnis: Werkzeug',
    );
    expect(only([ev('PermissionRequest', { tool: 'Zzz' })]).activity).toBe('braucht Erlaubnis');
    expect(only([ev('PermissionRequest')]).activity).toBe('braucht Erlaubnis');
  });
  it('Notification permission_prompt alone -> permission (fallback when PermissionRequest is lost)', () => {
    expect(
      only([ev('PreToolUse'), ev('Notification', { notification: 'permission_prompt' })]),
    ).toMatchObject({
      state: 'permission',
    });
  });
  it('Notification permission_prompt keeps an existing permission state and its since', () => {
    const first = ev('PermissionRequest', { tool: 'Bash' });
    const second = ev('Notification', { notification: 'permission_prompt' });
    const member = only([first, second]);
    expect(member.activity).toBe('braucht Erlaubnis: Befehl');
    expect(member.since).toBe(new Date(first.ts).toISOString());
  });
  it.each(['elicitation_dialog', 'agent_needs_input'])(
    'Notification %s -> question',
    (notification) => {
      expect(only([ev('Notification', { notification })])).toMatchObject({ state: 'question' });
    },
  );
  it('other notifications change nothing', () => {
    expect(
      only([ev('PreToolUse'), ev('Notification', { notification: 'idle_prompt' })]),
    ).toMatchObject({
      state: 'working',
    });
  });
  it('Stop and Interrupt -> main paused', () => {
    for (const name of ['Stop', 'Interrupt'] as const) {
      expect(only([ev('PreToolUse'), ev(name)])).toMatchObject({
        state: 'paused',
        activity: 'wartet auf dich',
      });
    }
  });
  it('StopFailure -> paused with error enum', () => {
    expect(only([ev('StopFailure', { error: 'rate_limit' })])).toMatchObject({
      state: 'paused',
      activity: 'Fehler: rate_limit',
    });
    expect(only([ev('StopFailure')]).activity).toBe('Fehler');
  });
  it('keeps since while the state is unchanged and updates it on change', () => {
    const a = ev('PreToolUse', { tool: 'Bash' });
    const b = ev('PreToolUse', { tool: 'Edit' });
    const c = ev('PostToolUse');
    expect(only([a, b]).since).toBe(new Date(a.ts).toISOString());
    expect(only([a, b, c]).since).toBe(new Date(c.ts).toISOString());
  });
  it('unknown agent names are still shown', () => {
    const s = snap([ev('SubagentStart', { agentId: 'x1', agentType: 'plugin:unknown' })]);
    expect(s.active[0]?.agentName).toBe('plugin:unknown');
  });
  it('empty agentType is shown as generic agent', () => {
    const s = snap([ev('SubagentStart', { agentId: 'x1' })]);
    expect(s.active[0]).toMatchObject({ agentName: 'agent', role: 'subagent' });
  });
});

describe('subagents', () => {
  it('SubagentStart creates a thinking member with the matching Agent task description', () => {
    const s = snap([
      ev('PreToolUse', {
        tool: 'Agent',
        task: { agentType: 'backend', description: 'Write schema' },
      }),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
    ]);
    const sub = s.active.find((m) => m.role === 'subagent');
    expect(sub).toMatchObject({
      key: 'agent:a1',
      agentName: 'backend',
      state: 'thinking',
      activity: 'Write schema',
    });
    expect(s.idle.map((a) => a.name)).toEqual(['frontend']);
  });

  it('assigns the oldest matching task first and only to the same agent type', () => {
    const s = snap([
      ev('PreToolUse', { tool: 'Agent', task: { agentType: 'backend', description: 'first' } }),
      ev('PreToolUse', { tool: 'Agent', task: { agentType: 'frontend', description: 'ui' } }),
      ev('PreToolUse', { tool: 'Agent', task: { agentType: 'backend', description: 'second' } }),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'a2', agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'a3', agentType: 'backend' }),
    ]);
    const text = (key: string) => s.active.find((m) => m.key === key)?.activity;
    expect(text('agent:a1')).toBe('first');
    expect(text('agent:a2')).toBe('second');
    expect(text('agent:a3')).toBe('denkt nach');
  });

  it('subagent tool events change only the subagent', () => {
    const s = snap([
      ev('UserPromptSubmit'),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('PreToolUse', { agentId: 'a1', agentType: 'backend', tool: 'Edit' }),
      ev('PermissionRequest', { agentId: 'a1', agentType: 'backend', tool: 'Bash' }),
    ]);
    expect(s.active.find((m) => m.role === 'moderator')?.state).toBe('thinking');
    expect(s.active.find((m) => m.role === 'subagent')?.state).toBe('permission');
  });

  it('SubagentStop removes the member; late events do not resurrect it', () => {
    const s = snap([
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('SubagentStop', { agentId: 'a1', agentType: 'backend' }),
      ev('PostToolUse', { agentId: 'a1', agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
    ]);
    expect(s.active).toEqual([]);
  });

  it('SubagentStop without SubagentStart is a no-op', () => {
    const s = snap([
      ev('UserPromptSubmit'),
      ev('SubagentStop', { agentId: 'zz', agentType: 'backend' }),
    ]);
    expect(s.active).toHaveLength(1);
    expect(snap([ev('SubagentStop')]).active).toEqual([]);
  });

  it('a tool event from a subagent without SubagentStart creates the member', () => {
    const s = snap([ev('PreToolUse', { agentId: 'a9', agentType: 'devops', tool: 'Bash' })]);
    expect(s.active.find((m) => m.role === 'subagent')).toMatchObject({
      agentName: 'devops',
      state: 'working',
    });
  });

  it('SubagentStart without agentId and a repeated SubagentStart are ignored', () => {
    const s = snap([
      ev('SubagentStart', { agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('PreToolUse', { agentId: 'a1', agentType: 'backend', tool: 'Edit' }),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
    ]);
    expect(s.active).toHaveLength(1);
    expect(s.active[0]?.state).toBe('working');
  });

  it('handles events out of order by sorting on ts', () => {
    const stop = ev('Stop');
    const work = ev('PreToolUse', { tool: 'Bash' });
    // work happened after stop in time, but arrived first in the file
    const s = snap([work, stop]);
    expect(s.active[0]?.state).toBe('working');
  });

  it('caps open Agent tasks per session at 20 (oldest dropped)', () => {
    const events: LobbyEvent[] = [];
    for (let i = 0; i < 25; i += 1) {
      events.push(
        ev('PreToolUse', {
          tool: 'Agent',
          task: { agentType: 'backend', description: `t${String(i)}` },
        }),
      );
    }
    events.push(ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }));
    const sub = snap(events).active.find((m) => m.role === 'subagent');
    expect(sub?.activity).toBe('t5');
  });
});

describe('instances and many agents', () => {
  it('numbers members of the same agent type 1, 2, ...', () => {
    const s = snap([
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'a2', agentType: 'backend' }),
      ev('SubagentStart', { agentId: 'f1', agentType: 'frontend' }),
    ]);
    const byKey = (k: string) => s.active.find((m) => m.key === k)?.instance;
    expect(byKey('agent:a1')).toBe(1);
    expect(byKey('agent:a2')).toBe(2);
    expect(byKey('agent:f1')).toBe(1);
  });

  it('numbers several moderator sessions too', () => {
    const s = snap([
      ev('SessionStart', { sessionId: 's1' }),
      ev('SessionStart', { sessionId: 's2' }),
    ]);
    expect(s.active.map((m) => m.instance).sort()).toEqual([1, 2]);
  });

  it('handles 25 parallel agents of the same type', () => {
    const events = Array.from({ length: 25 }, (_, i) =>
      ev('SubagentStart', { agentId: `a${String(i)}`, agentType: 'backend' }),
    );
    const s = snap(events);
    expect(s.active).toHaveLength(25);
    expect(new Set(s.active.map((m) => m.instance)).size).toBe(25);
    expect(s.errors).toEqual([]);
  });
});

describe('stale and ended', () => {
  it('removes working/thinking after 30 min', () => {
    const at = (age: number) =>
      buildLobbySnapshot([{ ...ev('PreToolUse'), ts: iso(-age) }], agents, NOW);
    expect(at(30 * MIN).active).toHaveLength(1);
    expect(at(30 * MIN + 1).active).toHaveLength(0);
    const thinking = { ...ev('UserPromptSubmit'), ts: iso(-30 * MIN - 1) };
    expect(buildLobbySnapshot([thinking], agents, NOW).active).toHaveLength(0);
  });

  it.each(['PermissionRequest', 'Stop'] as const)('removes %s only after 4 h', (name) => {
    const at = (age: number) => buildLobbySnapshot([{ ...ev(name), ts: iso(-age) }], agents, NOW);
    expect(at(240 * MIN).active).toHaveLength(1);
    expect(at(240 * MIN + 1).active).toHaveLength(0);
  });

  it('removes question after 4 h', () => {
    const at = (age: number) =>
      buildLobbySnapshot(
        [{ ...ev('PreToolUse', { tool: 'AskUserQuestion' }), ts: iso(-age) }],
        agents,
        NOW,
      );
    expect(at(60 * MIN).active).toHaveLength(1);
    expect(at(240 * MIN + 1).active).toHaveLength(0);
  });

  it('removes a stale subagent but keeps a main session that is waiting for it', () => {
    const s = snap([
      { ...ev('Stop'), ts: iso(-60 * MIN) },
      { ...ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }), ts: iso(-40 * MIN) },
    ]);
    expect(s.active.map((m) => m.role)).toEqual(['moderator']);
  });

  it('keeps a working main session alive while its subagent is active', () => {
    const s = snap([
      { ...ev('PreToolUse', { tool: 'Agent' }), ts: iso(-45 * MIN) },
      { ...ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }), ts: iso(-44 * MIN) },
      { ...ev('PreToolUse', { agentId: 'a1', agentType: 'backend' }), ts: iso(-1 * MIN) },
    ]);
    expect(s.active).toHaveLength(2);
  });

  it('removes subagents together with a stale main session', () => {
    const s = snap([
      { ...ev('PreToolUse', { tool: 'Agent' }), ts: iso(-50 * MIN) },
      { ...ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }), ts: iso(-45 * MIN) },
    ]);
    expect(s.active).toEqual([]);
  });

  it('drops a session that only has subagents once they are all stale', () => {
    const s = snap([
      { ...ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }), ts: iso(-45 * MIN) },
    ]);
    expect(s.active).toEqual([]);
  });

  it('SessionEnd removes the session and all its subagents, not other sessions', () => {
    const s = snap([
      ev('SessionStart'),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
      ev('SessionStart', { sessionId: 's2' }),
      ev('SessionEnd'),
    ]);
    expect(s.active.map((m) => m.key)).toEqual(['session:s2']);
  });

  it('ignores events older than 24 h or too far in the future when building', () => {
    const old = { ...ev('PreToolUse'), ts: iso(-25 * 60 * MIN) };
    const future = { ...ev('PreToolUse'), ts: iso(5 * MIN) };
    const broken = { ...ev('PreToolUse'), ts: 'garbage' };
    expect(snap([old, future, broken]).active).toEqual([]);
  });
});

describe('idle and sorting', () => {
  it('lists agents without a member as idle and busy ones not', () => {
    const s = snap([
      ev('UserPromptSubmit'),
      ev('SubagentStart', { agentId: 'a1', agentType: 'backend' }),
    ]);
    expect(s.idle).toEqual([{ name: 'frontend' }]);
  });

  it('sorts permission, question, working, thinking, paused, then by since', () => {
    const s = snap([
      ev('Stop', { sessionId: 'p' }),
      ev('UserPromptSubmit', { sessionId: 't' }),
      ev('PreToolUse', { sessionId: 'w2' }),
      ev('PreToolUse', { sessionId: 'w1' }),
      ev('PreToolUse', { sessionId: 'q', tool: 'AskUserQuestion' }),
      ev('PermissionRequest', { sessionId: 'pr' }),
    ]);
    expect(s.active.map((m) => m.key)).toEqual([
      'session:pr',
      'session:q',
      'session:w2',
      'session:w1',
      'session:t',
      'session:p',
    ]);
  });

  it('limits idle agents to 50', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `a${String(i)}`, description: '' }));
    expect(snap([], many).idle).toHaveLength(50);
  });
});

describe('limits (D-2)', () => {
  it('keeps at most 50 members and reports a SourceError with source activity', () => {
    const events = Array.from({ length: 60 }, (_, i) =>
      ev('UserPromptSubmit', { sessionId: `s${String(i)}` }),
    );
    events.push(ev('PermissionRequest', { sessionId: 'late' }));
    const s = snap(events);
    expect(s.active).toHaveLength(50);
    expect(s.active[0]?.key).toBe('session:late');
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0]?.source).toBe('activity');
  });

  it('processes 10 000 events from 500 sessions quickly and within limits', () => {
    const events: LobbyEvent[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      events.push(
        ev('PreToolUse', {
          sessionId: `s${String(i % 500)}`,
          tool: 'Agent',
          task: { agentType: 'backend', description: 'x' },
        }),
      );
    }
    const start = performance.now();
    const s = snap(events);
    const elapsed = performance.now() - start;
    expect(s.active).toHaveLength(50);
    expect(s.errors).toHaveLength(1);
    expect(elapsed).toBeLessThan(2000); // großzügig, nur Schutz vor quadratischem Verhalten
  });
});

describe('D-1 fallback', () => {
  it('Notification permission_prompt without PermissionRequest yields permission', () => {
    const s = snap([
      ev('UserPromptSubmit'),
      ev('Notification', { notification: 'permission_prompt' }),
    ]);
    expect(s.active[0]?.state).toBe('permission');
  });
});
