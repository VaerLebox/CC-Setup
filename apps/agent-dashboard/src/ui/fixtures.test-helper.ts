import {
  DASHBOARD_SNAPSHOT_VERSION,
  type DashboardSnapshot,
  type WorkItem,
} from '@cc-setup/shared';

export const REPO = 'marc/cc-setup';

export function item(number: number, overrides: Partial<WorkItem> = {}): WorkItem {
  const kind = overrides.kind ?? 'issue';
  return {
    kind,
    number,
    title: `Titel ${String(number)}`,
    url: `https://github.com/${REPO}/${kind === 'pr' ? 'pull' : 'issues'}/${String(number)}`,
    checks: 'none',
    updatedAt: '2026-12-10T10:00:00Z',
    ...overrides,
  };
}

export function snapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  return {
    version: DASHBOARD_SNAPSHOT_VERSION,
    generatedAt: '2026-12-10T12:00:00Z',
    repo: REPO,
    agents: [],
    unassigned: [],
    errors: [],
    ...overrides,
  };
}
