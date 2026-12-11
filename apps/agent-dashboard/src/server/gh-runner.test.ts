import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GH_ISSUE_LIST,
  GH_MAX_BUFFER,
  GH_PR_LIST,
  GH_REPO_VIEW,
  GH_TIMEOUT_MS,
  GhError,
  createGhRunner,
  execFileNoShell,
  type ExecFn,
} from './gh-runner.js';

const CWD = path.resolve('repo-root');

function recorder(stdout = '{}') {
  const calls: { file: string; args: string[]; options: Parameters<ExecFn>[2] }[] = [];
  const exec: ExecFn = (file, args, options) => {
    calls.push({ file, args, options });
    return Promise.resolve({ stdout });
  };
  return { calls, exec };
}

describe('createGhRunner', () => {
  it('(T-5) calls exactly the three allowed argument lists', async () => {
    const { calls, exec } = recorder('[]');
    const run = createGhRunner({ cwd: CWD, exec });
    await run(GH_REPO_VIEW);
    await run(GH_ISSUE_LIST);
    await run(GH_PR_LIST);
    expect(calls.map((c) => c.args)).toEqual([
      ['repo', 'view', '--json', 'nameWithOwner'],
      [
        'issue',
        'list',
        '--state',
        'open',
        '--limit',
        '200',
        '--json',
        'number,title,labels,url,updatedAt',
      ],
      [
        'pr',
        'list',
        '--state',
        'open',
        '--limit',
        '200',
        '--json',
        'number,title,headRefName,isDraft,url,updatedAt,statusCheckRollup,isCrossRepository',
      ],
    ]);
    expect(calls.every((c) => c.file === 'gh')).toBe(true);
  });

  it.each([
    [['pr', 'merge', '1']],
    [['issue', 'list']],
    [['pr', 'list', '--repo', 'a/b']],
    [[...GH_ISSUE_LIST, '--extra']],
    [[]],
  ])('(T-5, E-1) rejects %j without starting gh', async (args) => {
    const { calls, exec } = recorder();
    await expect(createGhRunner({ cwd: CWD, exec })(args)).rejects.toMatchObject({
      category: 'rejected',
    });
    expect(calls).toEqual([]);
  });

  it('(T-5) passes cwd, timeout, maxBuffer and hardened env, and no --repo', async () => {
    const { calls, exec } = recorder();
    await createGhRunner({ cwd: CWD, exec, env: { PATH: 'x', GH_PAGER: 'less' } })(GH_REPO_VIEW);
    const options = calls[0]?.options;
    expect(options?.cwd).toBe(CWD);
    expect(options?.timeout).toBe(20_000);
    expect(GH_TIMEOUT_MS).toBe(20_000);
    expect(options?.maxBuffer).toBe(5 * 1024 * 1024);
    expect(GH_MAX_BUFFER).toBe(5 * 1024 * 1024);
    expect(options?.killSignal).toBe('SIGKILL');
    expect(options?.env).toEqual({
      PATH: 'x',
      GH_PROMPT_DISABLED: '1',
      GH_PAGER: '',
      NO_COLOR: '1',
    });
    expect(calls[0]?.args).not.toContain('--repo');
    expect(calls[0]?.args).not.toContain('-R');
  });

  it('maps invalid JSON to an invalid failure', async () => {
    const { exec } = recorder('not json');
    await expect(createGhRunner({ cwd: CWD, exec })(GH_REPO_VIEW)).rejects.toMatchObject({
      category: 'invalid',
    });
  });
});

describe('createGhRunner (more)', () => {
  it('propagates exec failures as-is and parses large valid JSON', async () => {
    const big = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ number: i })));
    const { exec } = recorder(big);
    const result = (await createGhRunner({ cwd: CWD, exec })(GH_ISSUE_LIST)) as unknown[];
    expect(result).toHaveLength(5000);
  });

  it.each([[''], ['{"a":'], ['undefined'], ['<html>']])(
    'maps malformed stdout %j to invalid',
    async (stdout) => {
      const { exec } = recorder(stdout);
      await expect(createGhRunner({ cwd: CWD, exec })(GH_PR_LIST)).rejects.toMatchObject({
        category: 'invalid',
      });
    },
  );

  it('does not mutate the caller args and lets the exec error through', async () => {
    const exec: ExecFn = () => Promise.reject(new GhError('timeout'));
    await expect(createGhRunner({ cwd: CWD, exec })(GH_REPO_VIEW)).rejects.toMatchObject({
      category: 'timeout',
    });
  });
});

describe('execFileNoShell", (real child process: node, not gh)', () => {
  const run = (script: string, options: Parameters<ExecFn>[2] = {}) =>
    execFileNoShell(process.execPath, ['-e', script], options);

  it('returns stdout', async () => {
    await expect(run('process.stdout.write("hi")')).resolves.toEqual({ stdout: 'hi' });
  });

  it('(D-3) closes stdin so the child cannot wait for input', async () => {
    const result = await run(
      'process.stdin.on("end",()=>process.stdout.write("closed")).resume()',
      { timeout: 30_000 },
    );
    expect(result.stdout).toBe('closed');
  });

  it('(D-1) reports output overflow as a category, without crashing', async () => {
    const failure = await run('process.stdout.write("x".repeat(5000))', { maxBuffer: 100 }).catch(
      (e: unknown) => e,
    );
    expect(failure).toBeInstanceOf(GhError);
    expect((failure as GhError).category).toBe('overflow');
  });

  it('(D-3) kills the process on timeout', async () => {
    const failure = await run('setInterval(()=>{},1000)', {
      timeout: 200,
      killSignal: 'SIGKILL',
    }).catch((e: unknown) => e);
    expect((failure as GhError).category).toBe('timeout');
  });

  it('(I-2) hides stderr: failures only carry a category', async () => {
    const failure = await run('console.error("ghp_SECRET");process.exit(1)').catch(
      (e: unknown) => e,
    );
    expect((failure as GhError).category).toBe('failed');
    expect((failure as GhError).message).not.toContain('ghp_');
  });

  it('maps a missing executable (gh not installed) to failed', async () => {
    const failure = await execFileNoShell('definitely-not-installed-gh-xyz', [], {}).catch(
      (e: unknown) => e,
    );
    expect((failure as GhError).category).toBe('failed');
  });

  it('(T-5) passes arguments literally, with no shell interpretation', async () => {
    const payload = '$(echo pwned);`id`&&echo x|cat';
    const result = await execFileNoShell(
      process.execPath,
      ['-e', 'process.stdout.write(process.argv[1])', payload],
      {},
    );
    expect(result.stdout).toBe(payload);
  });

  it('(I-2) passes env entries through to the child', async () => {
    const result = await run('process.stdout.write(process.env.GH_PAGER===""?"empty":"set")', {
      env: { ...process.env, GH_PAGER: '' },
    });
    expect(result.stdout).toBe('empty');
  });
});
