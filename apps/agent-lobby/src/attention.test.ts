import { describe, expect, it } from 'vitest';
import { ALERT_GAP_MS, needsAttention } from './attention.js';
import { member } from './fixtures.test-helper.js';
import type { LobbyView } from './validate.js';

const view = (...active: ReturnType<typeof member>[]): LobbyView => ({ active, idle: [] });
const working = member({ key: 'agent:a' });
const permission = member({ key: 'agent:a', state: 'permission', activity: 'needs-you' });
const question = member({ key: 'agent:a', state: 'question', activity: 'has-question' });
const NOW = 1_000_000;

describe('needsAttention', () => {
  it('beeps on a new change to permission or question', () => {
    expect(needsAttention(view(working), view(permission), null, NOW)).toBe(true);
    expect(needsAttention(view(working), view(question), null, NOW)).toBe(true);
  });

  it('does not beep for waiting-for-agents', () => {
    const waiting = member({
      key: 'session:s',
      state: 'paused',
      activity: 'waiting-for-agents',
      waitingFor: ['qa'],
    });
    expect(needsAttention(view(working), view(waiting), null, NOW)).toBe(false);
  });

  it('beeps for a member that appears directly in permission', () => {
    expect(needsAttention(view(), view(permission), null, NOW)).toBe(true);
  });

  it('does not beep on first load (app start or reconnect), even for existing states', () => {
    expect(needsAttention(null, view(permission), null, NOW)).toBe(false);
    expect(needsAttention(null, view(question), NOW - 10 * ALERT_GAP_MS, NOW)).toBe(false);
  });

  it('does not beep in a loop while the state stays the same', () => {
    expect(needsAttention(view(permission), view(permission), null, NOW)).toBe(false);
    expect(needsAttention(view(question), view(question), NOW - 10 * ALERT_GAP_MS, NOW)).toBe(
      false,
    );
  });

  it('beeps when permission turns into question (a new change)', () => {
    expect(needsAttention(view(permission), view(question), null, NOW)).toBe(true);
  });

  it('does not beep for other states', () => {
    const thinking = member({ key: 'agent:a', state: 'thinking', activity: 'thinking' });
    expect(needsAttention(view(permission), view(thinking), null, NOW)).toBe(false);
    expect(needsAttention(view(working), view(thinking), null, NOW)).toBe(false);
  });

  it('beeps at most once per 30 seconds', () => {
    expect(needsAttention(view(working), view(permission), NOW - ALERT_GAP_MS + 1, NOW)).toBe(
      false,
    );
    expect(needsAttention(view(working), view(permission), NOW - ALERT_GAP_MS, NOW)).toBe(true);
    expect(ALERT_GAP_MS).toBe(30_000);
  });

  it('keeps the 30 s window across a reconnect (timestamp is not reset by prev = null)', () => {
    const lastAlertAt = NOW - 5_000;
    expect(needsAttention(null, view(permission), lastAlertAt, NOW)).toBe(false);
    expect(needsAttention(view(working), view(permission), lastAlertAt, NOW)).toBe(false);
  });
});

describe('needsAttention with plain waiting (#247)', () => {
  it('does not beep when a member switches to waiting without a board entry', () => {
    const working = member({
      key: 'k',
      role: 'moderator',
      agentName: 'moderator',
      state: 'working',
    });
    const waiting = member({ ...working, state: 'paused', activity: 'waiting' });
    expect(needsAttention(view(working), view(waiting), null, NOW)).toBe(false);
  });
});

describe('needsAttention with the question board (ADR 0009 addendum, #243)', () => {
  const calm = member({
    key: 'session:s',
    role: 'moderator',
    agentName: 'moderator',
    state: 'paused',
    activity: 'waiting-for-checks',
  });
  const alarm = (
    activity: 'waiting' | 'running-command',
    questionIds: string[] = ['q1'],
  ): ReturnType<typeof member> =>
    member({
      ...calm,
      activity,
      state: activity === 'waiting' ? 'paused' : 'working',
      needsUser: true,
      questionIds,
    });
  it('beeps once for a new question, not for later activity changes', () => {
    expect(needsAttention(view(calm), view(alarm('waiting')), null, NOW)).toBe(true);
    expect(needsAttention(view(alarm('waiting')), view(alarm('running-command')), null, NOW)).toBe(
      false,
    );
    expect(needsAttention(view(alarm('running-command')), view(alarm('waiting')), null, NOW)).toBe(
      false,
    );
  });
  it('beeps when a second question with a new id joins', () => {
    const next = view(alarm('waiting', ['q1', 'q2']));
    expect(needsAttention(view(alarm('waiting')), next, null, NOW)).toBe(true);
  });
  it('stays silent when a question is answered and the others remain', () => {
    const prev = view(alarm('waiting', ['q1', 'q2']));
    expect(needsAttention(prev, view(alarm('waiting', ['q2'])), null, NOW)).toBe(false);
  });
  it('beeps again when the board was empty in between and the id comes back', () => {
    expect(needsAttention(view(calm), view(alarm('waiting')), null, NOW)).toBe(true);
  });
  it('known behavior: a member returning to the list with board entries beeps again', () => {
    expect(needsAttention(view(), view(alarm('waiting')), null, NOW)).toBe(true);
  });
  it('does not beep on first load or restart for known entries', () => {
    expect(needsAttention(null, view(alarm('waiting')), null, NOW)).toBe(false);
  });
  it('still respects the 30 s gap', () => {
    expect(needsAttention(view(calm), view(alarm('waiting')), NOW - 1000, NOW)).toBe(false);
  });
});
