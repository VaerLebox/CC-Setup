import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '@cc-setup/shared';
import { GH_ISSUE_LIST, GH_PR_LIST, GH_REPO_VIEW, GhError } from './gh-runner.js';
import { GITHUB_CACHE_MS, REPO_ROOT, createSnapshotSource } from './snapshot-source.js';

const agents: AgentInfo[] = [{ name: 'backend', description: 'Backend' }];
const issue = {
  number: 5,
  title: 'Do it',
  labels: [{ name: 'agent:backend' }],
  url: 'https://github.com/o/r/issues/5',
  updatedAt: '2026-01-01T00:00:00Z',
};

type Reply = object | Error;

function setup(replies: Partial<Record<'repo' | 'issues' | 'prs', Reply>> = {}) {
  const calls: (readonly string[])[] = [];
  let running = 0;
  let maxRunning = 0;
  const logs: string[] = [];
  let time = 1_000_000;
  const runGh = async (args: readonly string[]): Promise<unknown> => {
    calls.push(args);
    running++;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    const key = args === GH_REPO_VIEW ? 'repo' : args === GH_ISSUE_LIST ? 'issues' : 'prs';
    const defaults = { repo: { nameWithOwner: 'o/r' }, issues: [issue], prs: [] };
    const reply = key in replies ? replies[key] : defaults[key];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const getSnapshot = createSnapshotSource({
    repoRoot: path.resolve('root'),
    runGh,
    readAgentList: () => Promise.resolve(agents),
    now: () => time,
    log: (m) => logs.push(m),
  });
  return {
    getSnapshot,
    calls,
    logs,
    maxRunning: () => maxRunning,
    advance: (ms: number) => (time += ms),
  };
}

describe('createSnapshotSource', () => {
  it('builds a snapshot via buildSnapshot without activity data', async () => {
    const { getSnapshot } = setup();
    const snapshot = await getSnapshot();
    expect(snapshot.repo).toBe('o/r');
    expect(snapshot.agents[0]?.issues.map((i) => i.number)).toEqual([5]);
    expect(snapshot.errors).toEqual([]);
    expect(Object.keys(snapshot).sort()).toEqual([
      'agents',
      'errors',
      'generatedAt',
      'repo',
      'unassigned',
      'version',
    ]);
  });

  it('(D-2) 10 concurrent requests cause exactly one call per command, one at a time', async () => {
    const { getSnapshot, calls, maxRunning } = setup();
    await Promise.all(Array.from({ length: 10 }, () => getSnapshot()));
    expect(calls).toEqual([GH_REPO_VIEW, GH_ISSUE_LIST, GH_PR_LIST]);
    expect(maxRunning()).toBe(1);
  });

  it('caches for 60 s, then queries again', async () => {
    const { getSnapshot, calls, advance } = setup();
    await getSnapshot();
    advance(GITHUB_CACHE_MS - 1);
    await getSnapshot();
    expect(calls).toHaveLength(3);
    advance(1);
    await getSnapshot();
    expect(calls).toHaveLength(6);
  });

  it('(T-1) invalid repo name gives a SourceError and no issues or PRs', async () => {
    const { getSnapshot, calls } = setup({ repo: { nameWithOwner: 'a/b; rm -rf' } });
    const snapshot = await getSnapshot();
    expect(calls).toEqual([GH_REPO_VIEW]);
    expect(snapshot.errors).toEqual([{ source: 'github', message: expect.any(String) as string }]);
    expect(snapshot.agents[0]?.issues).toEqual([]);
    expect(snapshot.unassigned).toEqual([]);
  });

  it('keeps other data when one source fails', async () => {
    const { getSnapshot, logs } = setup({ prs: new GhError('timeout') });
    const snapshot = await getSnapshot();
    expect(snapshot.agents[0]?.issues).toHaveLength(1);
    expect(snapshot.errors).toEqual([
      { source: 'github', message: 'GitHub hat nicht rechtzeitig geantwortet' },
    ]);
    expect(logs).toEqual(['source error: github/timeout']);
  });

  it('(D-1) overflow becomes a SourceError, not a crash', async () => {
    const { getSnapshot } = setup({ repo: new GhError('overflow') });
    const snapshot = await getSnapshot();
    expect(snapshot.errors).toEqual([{ source: 'github', message: 'GitHub-Antwort ist zu groß' }]);
  });

  it('(I-2, R-1) never leaks stderr, tokens or paths into snapshot or log', async () => {
    const leaking = Object.assign(new Error('boom ghp_SECRET123 /home/marc/.config/gh'), {
      stderr: 'token ghp_SECRET123',
    });
    const { getSnapshot, logs } = setup({ repo: leaking });
    const snapshot = await getSnapshot();
    const everything = JSON.stringify(snapshot) + logs.join('\n');
    expect(everything).not.toContain('ghp_');
    expect(everything).not.toContain('/home/');
    expect(snapshot.errors[0]?.message).toBe(
      'GitHub ist nicht erreichbar oder gh ist nicht angemeldet',
    );
  });

  it('reports an agents SourceError without path details when the list cannot be read', async () => {
    const logs: string[] = [];
    const getSnapshot = createSnapshotSource({
      runGh: (args) => Promise.resolve(args === GH_REPO_VIEW ? { nameWithOwner: 'o/r' } : []),
      readAgentList: () => Promise.reject(new Error('ENOENT /secret/path')),
      log: (m) => logs.push(m),
    });
    const snapshot = await getSnapshot();
    expect(snapshot.errors).toEqual([
      { source: 'agents', message: 'Agentenliste konnte nicht gelesen werden' },
    ]);
    expect(JSON.stringify(snapshot) + logs.join()).not.toContain('/secret');
  });

  it('(T-7) uses a fixed repo root derived from the package location', () => {
    expect(path.isAbsolute(REPO_ROOT)).toBe(true);
    expect(path.basename(REPO_ROOT)).not.toBe('server');
  });
});
