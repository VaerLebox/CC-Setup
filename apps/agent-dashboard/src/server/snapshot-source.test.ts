import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentInfo } from '@cc-setup/shared';
import { GH_ISSUE_LIST, GH_PR_LIST, GH_REPO_VIEW, GhError } from './gh-runner.js';
import {
  GITHUB_CACHE_MS,
  GITHUB_FAILURE_CACHE_MS,
  REPO_ROOT,
  createSnapshotSource,
} from './snapshot-source.js';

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
    readAgentList: () => Promise.resolve({ agents, unreadable: 0 }),
    now: () => time,
    monotonic: () => time,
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

  it('caches a failure for 10 s, then retries and recovers', async () => {
    let failing = true;
    let time = 5_000;
    const calls: (readonly string[])[] = [];
    const getSnapshot = createSnapshotSource({
      repoRoot: path.resolve('root'),
      now: () => time,
      monotonic: () => time,
      readAgentList: () => Promise.resolve({ agents, unreadable: 0 }),
      runGh: (args) => {
        calls.push(args);
        if (failing) return Promise.reject(new GhError('failed'));
        return Promise.resolve(args === GH_REPO_VIEW ? { nameWithOwner: 'o/r' } : []);
      },
    });
    expect((await getSnapshot()).errors).toHaveLength(1);
    failing = false;
    time += GITHUB_FAILURE_CACHE_MS - 1;
    expect((await getSnapshot()).errors).toHaveLength(1);
    expect(calls).toEqual([GH_REPO_VIEW]);
    time += 1;
    const recovered = await getSnapshot();
    expect(recovered.errors).toEqual([]);
    expect(recovered.repo).toBe('o/r');
  });

  it('(T1) one unreadable agent file gives one agents SourceError and keeps the agents', async () => {
    const getSnapshot = createSnapshotSource({
      runGh: (args) => Promise.resolve(args === GH_REPO_VIEW ? { nameWithOwner: 'o/r' } : []),
      readAgentList: () => Promise.resolve({ agents, unreadable: 3 }),
    });
    const snapshot = await getSnapshot();
    expect(snapshot.agents.map((a) => a.agent.name)).toEqual(['backend']);
    expect(snapshot.errors).toEqual([
      { source: 'agents', message: 'Eine Agentendatei konnte nicht gelesen werden' },
    ]);
  });

  it('(S4) a clock jump back expires the cache; the wall clock only feeds generatedAt', async () => {
    const { getSnapshot, calls, advance } = setup();
    await getSnapshot();
    advance(-5_000);
    await getSnapshot();
    expect(calls).toHaveLength(6);
  });

  it('(S4) never starts a second collect while one is in flight, even past the TTL', async () => {
    let time = 0;
    let started = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const getSnapshot = createSnapshotSource({
      repoRoot: path.resolve('root'),
      now: () => time,
      monotonic: () => time,
      readAgentList: () => Promise.resolve({ agents, unreadable: 0 }),
      runGh: async (args) => {
        if (args === GH_REPO_VIEW) {
          started++;
          await gate;
          return { nameWithOwner: 'o/r' };
        }
        return [];
      },
    });
    const first = getSnapshot();
    time += GITHUB_CACHE_MS * 10;
    const second = getSnapshot();
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toBe(1);
    release();
    await Promise.all([first, second]);
    expect(started).toBe(1);
  });

  it('(R3) success is cached for 60 s while a partial failure is retried after 10 s', async () => {
    const { getSnapshot, calls, advance } = setup({ prs: new GhError('failed') });
    await getSnapshot();
    advance(GITHUB_FAILURE_CACHE_MS - 1);
    await getSnapshot();
    expect(calls).toHaveLength(3);
    advance(1);
    await getSnapshot();
    expect(calls).toHaveLength(6);
  });

  it('reports distinct errors when issues and PRs fail differently, with repo kept', async () => {
    const { getSnapshot } = setup({
      issues: new GhError('invalid'),
      prs: new GhError('overflow'),
    });
    const snapshot = await getSnapshot();
    expect(snapshot.repo).toBe('o/r');
    expect(snapshot.errors.map((e) => e.message)).toEqual([
      'GitHub-Antwort ist ungültig',
      'GitHub-Antwort ist zu groß',
    ]);
  });

  it('deduplicates identical errors when issues and PRs both fail', async () => {
    const { getSnapshot } = setup({ issues: new GhError('timeout'), prs: new GhError('timeout') });
    expect((await getSnapshot()).errors).toHaveLength(1);
  });

  it('keeps PRs and reports an error when only issues fail', async () => {
    const { getSnapshot } = setup({ issues: new GhError('failed') });
    const snapshot = await getSnapshot();
    expect(snapshot.errors).toHaveLength(1);
    expect(snapshot.agents[0]?.issues).toEqual([]);
  });

  it.each([[null], ['text'], [42], [{ nameWithOwner: 5 }], [[]], [{}]])(
    'rejects malformed repo view reply %j without crashing',
    async (reply) => {
      const { getSnapshot, calls } = setup({ repo: reply as object });
      const snapshot = await getSnapshot();
      expect(calls).toEqual([GH_REPO_VIEW]);
      expect(snapshot.errors).toHaveLength(1);
    },
  );

  it.each([[null], ['x'], [{ a: 1 }], [[null, 1, 'x', { number: 'NaN' }]]])(
    'survives malformed issue/PR payload %j',
    async (payload) => {
      const { getSnapshot } = setup({ issues: payload as object, prs: payload as object });
      const snapshot = await getSnapshot();
      expect(snapshot.repo).toBe('o/r');
      expect(snapshot.agents[0]?.issues).toEqual([]);
    },
  );

  it('does not leak the repo root path into snapshot or logs on gh failure', async () => {
    const { getSnapshot, logs } = setup({ repo: new GhError('failed') });
    const text = JSON.stringify(await getSnapshot()) + logs.join();
    expect(text).not.toContain(path.resolve('root'));
  });

  it('(T-7) uses a fixed repo root derived from the package location', () => {
    expect(path.isAbsolute(REPO_ROOT)).toBe(true);
    expect(path.basename(REPO_ROOT)).not.toBe('server');
  });
});
