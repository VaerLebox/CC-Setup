import { describe, expect, it } from 'vitest';
import { buildSnapshot, DASHBOARD_SNAPSHOT_VERSION, type AgentInfo } from './index.js';

const REPO = 'marc/cc-setup';
const agents: AgentInfo[] = [
  { name: 'backend', description: 'b' },
  { name: 'frontend', description: 'f' },
];

const issue = (number: number, labels: string[]): Record<string, unknown> => ({
  number,
  title: `Issue ${String(number)}`,
  url: `https://github.com/${REPO}/issues/${String(number)}`,
  updatedAt: '2026-12-07T10:00:00Z',
  labels: labels.map((name) => ({ name })),
});
const pr = (
  number: number,
  headRefName: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  number,
  title: `PR ${String(number)}`,
  url: `https://github.com/${REPO}/pull/${String(number)}`,
  updatedAt: '2026-12-07T10:00:00Z',
  headRefName,
  isDraft: false,
  isCrossRepository: false,
  statusCheckRollup: [],
  ...over,
});

const build = (issues: unknown[], pullRequests: unknown[]): ReturnType<typeof buildSnapshot> =>
  buildSnapshot({ repo: REPO, generatedAt: '2026-12-07T12:00:00Z', agents, issues, pullRequests });

const numbers = (items: { number: number }[] | undefined): number[] =>
  (items ?? []).map((i) => i.number);

describe('buildSnapshot', () => {
  it('fills the snapshot envelope', () => {
    const snapshot = buildSnapshot({
      repo: REPO,
      generatedAt: '2026-12-07T12:00:00Z',
      agents,
      issues: [],
      pullRequests: [],
      errors: [{ source: 'github', message: 'GitHub nicht erreichbar' }],
    });
    expect(snapshot).toMatchObject({
      version: DASHBOARD_SNAPSHOT_VERSION,
      repo: REPO,
      generatedAt: '2026-12-07T12:00:00Z',
      unassigned: [],
      errors: [{ source: 'github', message: 'GitHub nicht erreichbar' }],
    });
    expect(snapshot.agents.map((a) => a.agent.name)).toEqual(['backend', 'frontend']);
    expect(
      buildSnapshot({ ...{ repo: REPO, generatedAt: 'x', agents, issues: [], pullRequests: [] } })
        .errors,
    ).toEqual([]);
  });

  it('assigns issues by agent label and PRs by branch issue number', () => {
    const s = build(
      [issue(9, ['agent:backend']), issue(10, ['agent:frontend'])],
      [pr(20, 'feat/9-x')],
    );
    expect(numbers(s.agents[0]?.issues)).toEqual([9]);
    expect(numbers(s.agents[0]?.pullRequests)).toEqual([20]);
    expect(numbers(s.agents[1]?.issues)).toEqual([10]);
    expect(numbers(s.agents[1]?.pullRequests)).toEqual([]);
    expect(s.unassigned).toEqual([]);
  });

  it('puts unlabeled issues and PRs without matching issue into unassigned', () => {
    const s = build([issue(9, ['bug'])], [pr(20, 'feat/9-x'), pr(21, 'main'), pr(22, 'feat/99-x')]);
    expect(numbers(s.unassigned)).toEqual([9, 20, 21, 22]);
    expect(s.agents.every((a) => a.issues.length === 0 && a.pullRequests.length === 0)).toBe(true);
  });

  it('lists an issue with several agent labels under each agent', () => {
    const s = build([issue(9, ['agent:backend', 'agent:frontend'])], [pr(20, 'fix/9-y')]);
    expect(numbers(s.agents[0]?.issues)).toEqual([9]);
    expect(numbers(s.agents[1]?.issues)).toEqual([9]);
    expect(numbers(s.agents[0]?.pullRequests)).toEqual([20]);
    expect(numbers(s.agents[1]?.pullRequests)).toEqual([20]);
  });

  it('lists an issue only once per agent even with duplicate labels', () => {
    const s = build([issue(9, ['agent:backend', 'agent:backend'])], []);
    expect(numbers(s.agents[0]?.issues)).toEqual([9]);
  });

  it('ignores labels of unknown agents; no known agent left means unassigned', () => {
    const s = build([issue(9, ['agent:ghost']), issue(10, ['agent:ghost', 'agent:backend'])], []);
    expect(numbers(s.unassigned)).toEqual([9]);
    expect(numbers(s.agents[0]?.issues)).toEqual([10]);
  });

  it('requires exactly matching labels (S-4)', () => {
    const labels = [
      'Agent:backend',
      'agent: backend',
      'agent:backend ',
      'agent:backend-x',
      'xagent:backend',
    ];
    const s = build(
      labels.map((l, i) => issue(i + 1, [l])),
      [],
    );
    expect(s.unassigned).toHaveLength(labels.length);
  });

  it('puts fork PRs into unassigned even if branch and issue match (S-4)', () => {
    const s = build(
      [issue(9, ['agent:backend'])],
      [pr(20, 'feat/9-x', { isCrossRepository: true })],
    );
    expect(numbers(s.unassigned)).toEqual([20]);
    expect(numbers(s.agents[0]?.pullRequests)).toEqual([]);
  });

  it('carries check state and draft flag of PRs', () => {
    const s = build(
      [issue(9, ['agent:backend'])],
      [
        pr(20, 'feat/9-x', {
          isDraft: true,
          statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }],
        }),
      ],
    );
    expect(s.agents[0]?.pullRequests[0]).toMatchObject({ checks: 'failure', isDraft: true });
  });

  it('drops invalid entries and does not leak extra fields', () => {
    const s = build(
      [issue(9, ['agent:backend']), { ...issue(10, []), url: 'https://evil.example/' }],
      [{ ...pr(20, 'feat/9-x'), body: 'secret' }, null],
    );
    expect(numbers(s.agents[0]?.issues)).toEqual([9]);
    expect(JSON.stringify(s)).not.toContain('secret');
    expect(s.unassigned).toEqual([]);
  });

  it('throws for an invalid repo', () => {
    expect(() =>
      buildSnapshot({ repo: '--x', generatedAt: 'x', agents, issues: [], pullRequests: [] }),
    ).toThrow(TypeError);
  });
});
