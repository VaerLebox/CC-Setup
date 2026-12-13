import { LOBBY_ACTIVITIES } from '@cc-setup/shared';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_TEXT,
  STATE_CLASS,
  STATE_TEXT,
  avatarLetter,
  contentKey,
  idleLabel,
  memberLabels,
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
  it('uses the first letter as avatar and the exact name for idle moderator', () => {
    expect(avatarLetter('backend')).toBe('B');
    expect(avatarLetter('')).toBe('?');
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
