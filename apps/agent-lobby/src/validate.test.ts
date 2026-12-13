import { describe, expect, it } from 'vitest';
import { MAX_RESPONSE_BYTES, parseLobbyResponse } from './validate.js';
import { member, snapshot } from './fixtures.test-helper.js';

const parse = (value: unknown) => parseLobbyResponse(JSON.stringify(value));

describe('parseLobbyResponse (T-4)', () => {
  it('accepts a valid snapshot and keeps only active members and idle names', () => {
    expect(parse(snapshot())).toEqual({ active: [member()], idle: ['backend', 'security'] });
  });

  it('accepts waiting-for-agents with valid names and rejects every other waitingFor', () => {
    const ok = member({ activity: 'waiting-for-agents', waitingFor: ['frontend', 'plugin:x'] });
    expect(parse(snapshot({ active: [ok] }))?.active[0]).toEqual(ok);
    const bad = (m: Record<string, unknown>) =>
      parse(snapshot({ active: [{ ...member(), ...m }] }));
    const wa = { activity: 'waiting-for-agents' };
    expect(bad(wa)).toBeNull();
    expect(bad({ ...wa, waitingFor: [] })).toBeNull();
    expect(bad({ ...wa, waitingFor: ['a', 'a'] })).toBeNull();
    expect(bad({ ...wa, waitingFor: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBeNull();
    expect(bad({ ...wa, waitingFor: ['<b>x</b>'] })).toBeNull();
    expect(bad({ ...wa, waitingFor: [1] })).toBeNull();
    expect(bad({ ...wa, waitingFor: 'frontend' })).toBeNull();
    expect(bad({ ...wa, waitingFor: ['moderator'] })).toBeNull();
    expect(bad({ activity: 'waiting', waitingFor: ['frontend'] })).toBeNull();
  });

  it('rejects text that is not JSON or not an object', () => {
    expect(parseLobbyResponse('nope')).toBeNull();
    expect(parseLobbyResponse('[]')).toBeNull();
    expect(parseLobbyResponse('null')).toBeNull();
  });

  it('rejects a wrong version', () => {
    expect(parse({ ...snapshot(), version: 2 })).toBeNull();
  });

  it('rejects responses larger than 64 KiB', () => {
    const big = JSON.stringify({ ...snapshot(), pad: 'x'.repeat(MAX_RESPONSE_BYTES) });
    expect(parseLobbyResponse(big)).toBeNull();
  });

  it('rejects an unknown activity (exact match, no trimming, no prototype keys)', () => {
    for (const activity of ['Testing', ' testing', 'constructor', '__proto__', 'free text', 1]) {
      expect(parse(snapshot({ active: [member({ activity: activity as never })] }))).toBeNull();
    }
  });

  it('rejects an unknown state or role', () => {
    expect(parse(snapshot({ active: [member({ state: 'sleeping' as never })] }))).toBeNull();
    expect(parse(snapshot({ active: [member({ role: 'boss' as never })] }))).toBeNull();
  });

  it('rejects names and keys that do not match their pattern', () => {
    for (const agentName of ['<b>x</b>', 'a b', '', 'x'.repeat(65), 'ä']) {
      expect(parse(snapshot({ active: [member({ agentName })] }))).toBeNull();
    }
    expect(parse(snapshot({ active: [member({ key: 'other:1' })] }))).toBeNull();
    expect(parse(snapshot({ idle: [{ name: '<img src=x>' }] }))).toBeNull();
  });

  it('rejects an invalid instance number or time', () => {
    expect(parse(snapshot({ active: [member({ instance: 0 })] }))).toBeNull();
    expect(parse(snapshot({ active: [member({ instance: 1.5 })] }))).toBeNull();
    expect(parse(snapshot({ active: [member({ since: 'yesterday' })] }))).toBeNull();
    expect(parse({ ...snapshot(), generatedAt: 5 })).toBeNull();
  });

  it('accepts the moderator only with role and the exact name', () => {
    const moderator = member({ key: 'session:s1', role: 'moderator', agentName: 'moderator' });
    expect(parse(snapshot({ active: [moderator] }))).not.toBeNull();
    expect(parse(snapshot({ active: [{ ...moderator, agentName: 'Moderator' }] }))).toBeNull();
    expect(parse(snapshot({ active: [member({ agentName: 'moderator' })] }))).toBeNull();
  });

  it('rejects more than 50 active or idle entries', () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => member({ key: `agent:${String(i)}` }));
    expect(parse(snapshot({ active: many(50) }))).not.toBeNull();
    expect(parse(snapshot({ active: many(51) }))).toBeNull();
    const idle = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `a${String(i)}` }));
    expect(parse(snapshot({ idle: idle(50) }))).not.toBeNull();
    expect(parse(snapshot({ idle: idle(51) }))).toBeNull();
  });

  it('checks idle colors against the fixed list', () => {
    expect(parse(snapshot({ idle: [{ name: 'a', color: 'red' }] }))).not.toBeNull();
    for (const color of ['expression(alert(1))', 'Red', 'constructor', 5]) {
      expect(parse(snapshot({ idle: [{ name: 'a', color: color as never }] }))).toBeNull();
    }
  });

  it('rejects malformed errors lists and wrong container types', () => {
    expect(parse({ ...snapshot(), errors: 'x' })).toBeNull();
    expect(parse({ ...snapshot(), errors: [1] })).toBeNull();
    expect(parse({ ...snapshot(), active: {} })).toBeNull();
    expect(parse({ ...snapshot(), idle: [null] })).toBeNull();
  });
});

describe('needsUser and questionIds', () => {
  const withFields = (needsUser: unknown, questionIds: unknown) =>
    parse(snapshot({ active: [{ ...member(), needsUser, questionIds } as never] }));
  it('accepts needsUser true with 1 to 5 distinct valid ids', () => {
    expect(withFields(true, ['q1'])?.active[0]).toMatchObject({
      needsUser: true,
      questionIds: ['q1'],
    });
    expect(withFields(true, ['a', 'b', 'c', 'd', 'e'])).not.toBeNull();
  });
  it('rejects every other needsUser value', () => {
    for (const bad of [false, 'true', 1, null, {}]) expect(withFields(bad, ['q1'])).toBeNull();
  });
  it('rejects needsUser without ids and ids without needsUser', () => {
    expect(withFields(true, undefined)).toBeNull();
    expect(withFields(undefined, ['q1'])).toBeNull();
  });
  it('rejects empty, too many, duplicate, malformed or non-array ids', () => {
    const bad = [
      [],
      ['a', 'b', 'c', 'd', 'e', 'f'],
      ['q1', 'q1'],
      ['a b'],
      ['a'.repeat(25)],
      [1],
      'q1',
    ];
    for (const ids of bad) expect(withFields(true, ids)).toBeNull();
  });
  it('accepts waiting-for-checks', () => {
    const m = member({ state: 'paused', activity: 'waiting-for-checks' });
    expect(parse(snapshot({ active: [m] }))?.active[0]).toEqual(m);
  });
});

describe('parseLobbyResponse usage (ADR 0010)', () => {
  const usage = { fiveHourPercent: 23, resetsAt: '2026-12-12T12:30:00.000Z' };

  it('keeps a valid usage and omits it when absent', () => {
    expect(parse(snapshot({ usage }))?.usage).toEqual(usage);
    expect(parse(snapshot())).not.toHaveProperty('usage');
  });

  it('drops only an invalid usage field, the snapshot stays valid', () => {
    const bad: unknown[] = [
      { ...usage, fiveHourPercent: 101 },
      { ...usage, fiveHourPercent: -1 },
      { ...usage, fiveHourPercent: 23.5 },
      { ...usage, fiveHourPercent: '23' },
      { ...usage, resetsAt: 'tomorrow' },
      { ...usage, resetsAt: 1765630800 },
      { fiveHourPercent: 23 },
      '<script>',
      null,
      [],
    ];
    for (const value of bad) {
      const view = parse({ ...snapshot(), usage: value });
      expect(view, JSON.stringify(value)).toEqual({
        active: [member()],
        idle: ['backend', 'security'],
      });
    }
  });

  it('ignores additional fields inside usage', () => {
    expect(parse(snapshot({ usage: { ...usage, html: '<b>' } as never }))?.usage).toEqual(usage);
  });
});
