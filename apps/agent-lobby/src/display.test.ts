import { LOBBY_ACTIVITIES } from '@cc-setup/shared';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_TEXT,
  activityText,
  STATE_CLASS,
  STATE_TEXT,
  AGENT_COLORS,
  FALLBACK_COLOR,
  agentColor,
  sortByAttention,
  waitsForUser,
  contentKey,
  idleLabel,
  memberLabels,
  ringFill,
} from './display.js';
import { member } from './fixtures.test-helper.js';

describe('fixed mapping tables', () => {
  it('has a German text for every activity and only for those', () => {
    expect(Object.keys(ACTIVITY_TEXT).sort()).toEqual([...LOBBY_ACTIVITIES].sort());
    for (const text of Object.values(ACTIVITY_TEXT)) expect(text.length).toBeGreaterThan(0);
  });

  it('has a text and a CSS class for every state', () => {
    for (const state of ['working', 'thinking', 'permission', 'question', 'paused'] as const) {
      expect(STATE_TEXT[state]).toBeTruthy();
      expect(STATE_CLASS[state]).toMatch(/^dot-[a-z]+$/);
    }
  });
});

describe('memberLabels', () => {
  it('numbers only duplicate agent types ("n8n 1", "n8n 2")', () => {
    const labels = memberLabels([
      member({ key: 'agent:1', agentName: 'n8n', instance: 1 }),
      member({ key: 'agent:2', agentName: 'n8n', instance: 2 }),
      member({ key: 'agent:3', agentName: 'backend', instance: 1 }),
    ]);
    expect(labels).toEqual(['n8n 1', 'n8n 2', 'backend']);
  });

  it('names the moderator only by role and exact name', () => {
    const moderator = member({ key: 'session:s', role: 'moderator', agentName: 'moderator' });
    expect(memberLabels([moderator])).toEqual(['Moderator']);
    const fake = member({ agentName: 'moderator-evil' });
    expect(memberLabels([fake])).toEqual(['moderator-evil']);
  });

  it('passes unknown agent names through as plain text', () => {
    expect(memberLabels([member({ agentName: 'plugin:new-agent' })])).toEqual(['plugin:new-agent']);
  });
});

describe('small helpers', () => {
  it('uses the exact name for the idle moderator', () => {
    expect(idleLabel('moderator')).toBe('Moderator');
    expect(idleLabel('backend')).toBe('backend');
  });

  it('builds the same content key for equal content', () => {
    expect(contentKey({ active: [member()], idle: ['a'] })).toBe(
      contentKey({ active: [member()], idle: ['a'] }),
    );
    expect(contentKey({ active: [], idle: ['a'] })).not.toBe(contentKey({ active: [], idle: [] }));
  });
});

describe('agent colors', () => {
  const names = [
    'moderator',
    'architect',
    'backend',
    'frontend',
    'mobile',
    'devops',
    'n8n',
    'reviewer',
    'security',
    'test-engineer',
    'efficiency',
  ];

  it('has a distinct color for every known agent, moderator in original orange', () => {
    const colors = names.map((n) => agentColor(n));
    expect(new Set(colors).size).toBe(names.length);
    expect(colors).not.toContain(FALLBACK_COLOR);
    expect(AGENT_COLORS['moderator']).toBe('#d97757');
  });

  it('uses the fixed fallback for unknown names and prototype keys', () => {
    expect(agentColor('plugin:new')).toBe(FALLBACK_COLOR);
    expect(agentColor('toString')).toBe(FALLBACK_COLOR);
    expect(agentColor('__proto__')).toBe(FALLBACK_COLOR);
  });
});

describe('attention order', () => {
  it('waits for the user on permission, question and their activities', () => {
    expect(waitsForUser(member({ state: 'permission', activity: 'working' }))).toBe(true);
    expect(waitsForUser(member({ state: 'question', activity: 'working' }))).toBe(true);
    for (const activity of ['needs-you', 'has-question'] as const) {
      expect(waitsForUser(member({ state: 'working', activity }))).toBe(true);
    }
    expect(waitsForUser(member({ state: 'paused', activity: 'error' }))).toBe(false);
    expect(waitsForUser(member({ state: 'working', activity: 'testing' }))).toBe(false);
  });

  it('does not count a plain waiting activity, only with needsUser', () => {
    const plain = member({ state: 'paused', activity: 'waiting' });
    expect(waitsForUser(plain)).toBe(false);
    expect(waitsForUser({ ...plain, needsUser: true })).toBe(true);
    const b = member({ key: 'b', state: 'permission' });
    expect(sortByAttention([plain, b])[0]?.key).toBe('b');
  });

  it('does not count waiting-for-agents as waiting for the user', () => {
    const m = member({ state: 'paused', activity: 'waiting-for-agents', waitingFor: ['qa'] });
    expect(waitsForUser(m)).toBe(false);
    expect(sortByAttention([m, member({ key: 'b', state: 'permission' })])[0]?.key).toBe('b');
  });

  it('counts needsUser as waiting, also while working, and sorts it up below the moderator', () => {
    const m = member({ key: 'a', state: 'working', activity: 'running-command', needsUser: true });
    expect(waitsForUser(m)).toBe(true);
    expect(waitsForUser(member({ state: 'paused', activity: 'waiting-for-checks' }))).toBe(false);
    const mod = member({ key: 'm', role: 'moderator', agentName: 'moderator', state: 'working' });
    const calm = member({ key: 'c' });
    expect(sortByAttention([calm, m, mod]).map((x) => x.key)).toEqual(['m', 'a', 'c']);
    const modAlarm = { ...mod, needsUser: true } as const;
    expect(sortByAttention([m, modAlarm]).map((x) => x.key)).toEqual(['m', 'a']);
  });

  it('shows the checks text', () => {
    expect(activityText({ activity: 'waiting-for-checks' })).toBe('wartet auf GitHub-Prüfungen');
  });

  it('shows the names as plain text', () => {
    const m = { activity: 'waiting-for-agents', waitingFor: ['frontend', 'reviewer'] } as const;
    expect(activityText({ ...m, waitingFor: [...m.waitingFor] })).toBe(
      'wartet auf frontend, reviewer',
    );
    expect(activityText({ activity: 'waiting' })).toBe('wartet');
    expect(activityText({ activity: 'waiting', needsUser: true })).toBe('wartet auf dich');
  });

  it('sorts waiting members first and keeps the order inside both groups', () => {
    const a = member({ key: 'a' });
    const b = member({ key: 'b', state: 'permission' });
    const c = member({ key: 'c' });
    const d = member({ key: 'd', activity: 'needs-you' });
    expect(sortByAttention([a, b, c, d]).map((m) => m.key)).toEqual(['b', 'd', 'a', 'c']);
    expect(sortByAttention([])).toEqual([]);
    const mod = member({ key: 'm', role: 'moderator', agentName: 'moderator' });
    expect(sortByAttention([a, b, mod]).map((m) => m.key)).toEqual(['m', 'b', 'a']);
    expect(sortByAttention([a, c]).map((m) => m.key)).toEqual(['a', 'c']);
  });
});

describe('ringFill', () => {
  it.each([
    [-5, '0 100'],
    [0, '0 100'],
    [100, '100 100'],
    [150, '100 100'],
  ])('clamps %d to %s', (percent, expected) => {
    expect(ringFill(percent)).toBe(expected);
  });
});
