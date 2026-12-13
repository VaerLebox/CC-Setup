import type { LobbyMember, LobbySnapshot } from '@cc-setup/shared';

export function member(overrides: Partial<LobbyMember> = {}): LobbyMember {
  return {
    key: 'agent:abc',
    role: 'subagent',
    agentName: 'frontend',
    instance: 1,
    state: 'working',
    activity: 'writing-code',
    since: '2026-12-12T10:00:00.000Z',
    ...overrides,
  };
}

export function snapshot(overrides: Partial<LobbySnapshot> = {}): LobbySnapshot {
  return {
    version: 1,
    generatedAt: '2026-12-12T10:00:05.000Z',
    active: [member()],
    idle: [{ name: 'backend', color: 'blue' }, { name: 'security' }],
    errors: [],
    ...overrides,
  };
}
