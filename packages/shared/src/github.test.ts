import { describe, expect, it } from 'vitest';
import {
  isGithubItemUrl,
  isValidRepo,
  issueNumberFromBranch,
  parseGhIssues,
  parseGhPullRequests,
  sanitizeDisplayText,
  summarizeChecks,
} from './index.js';

const REPO = 'marc/cc-setup';
const issue = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: 7,
  title: 'Title',
  url: 'https://github.com/marc/cc-setup/issues/7',
  updatedAt: '2026-12-07T10:00:00Z',
  labels: [],
  ...over,
});
const pr = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: 12,
  title: 'PR',
  url: 'https://github.com/marc/cc-setup/pull/12',
  updatedAt: '2026-12-07T10:00:00Z',
  headRefName: 'feat/7-x',
  isDraft: true,
  isCrossRepository: false,
  statusCheckRollup: [],
  ...over,
});

describe('isValidRepo (T-5)', () => {
  it.each(['marc/cc-setup', 'a/b', 'My-Org/repo.name_1'])('accepts %s', (repo) => {
    expect(isValidRepo(repo)).toBe(true);
  });
  it.each([
    '',
    'a',
    '--flag/x',
    'a/b/c',
    'a b/c',
    'a/..',
    'a/.x',
    'a/-x',
    '-a/b/../c',
    'a/' + 'b'.repeat(101),
    5,
    null,
  ])('rejects %j', (repo) => {
    expect(isValidRepo(repo)).toBe(false);
  });
  it('parsers throw for an invalid repo', () => {
    expect(() => parseGhIssues([], '--evil')).toThrow(TypeError);
    expect(() => parseGhPullRequests([], 'x')).toThrow(TypeError);
  });
});

describe('isGithubItemUrl (T-1)', () => {
  const ok = 'https://github.com/marc/cc-setup/issues/7';
  it('accepts the exact issue and pull URL', () => {
    expect(isGithubItemUrl(ok, REPO, 'issue', 7)).toBe(true);
    expect(isGithubItemUrl('https://github.com/marc/cc-setup/pull/7', REPO, 'pr', 7)).toBe(true);
  });
  it.each([
    'javascript:alert(1)',
    'https://github.com.evil.example/marc/cc-setup/issues/7',
    'https://github.com@evil.example/marc/cc-setup/issues/7',
    'https://user:pw@github.com/marc/cc-setup/issues/7',
    'http://github.com/marc/cc-setup/issues/7',
    'https://github.com:8443/marc/cc-setup/issues/7',
    'https://github.com/other/repo/issues/7',
    'https://github.com/marc/cc-setup/issues/8',
    'https://github.com/marc/cc-setup/pull/7',
    'https://github.com/marc/cc-setup/issues/7/',
    'https://github.com/marc/cc-setup/issues/7?x=1',
    'https://github.com/marc/cc-setup/issues/7#c',
    'https://github.com/marc/cc-setup/issues/07',
    'https://github.com/marc/cc-setup/issues/7/../../x',
    'not a url',
    '',
  ])('rejects %j', (url) => {
    expect(isGithubItemUrl(url, REPO, 'issue', 7)).toBe(false);
  });
  it('rejects non-strings, too long URLs and invalid repos', () => {
    expect(isGithubItemUrl(42, REPO, 'issue', 7)).toBe(false);
    expect(isGithubItemUrl(ok + 'a'.repeat(3000), REPO, 'issue', 7)).toBe(false);
    expect(isGithubItemUrl(ok, 'bad', 'issue', 7)).toBe(false);
  });
  it('drops entries with bad URLs in the parsers', () => {
    const bad = issue({ url: 'javascript:alert(1)' });
    const wrong = issue({ number: 8 });
    expect(parseGhIssues([bad, wrong, issue()], REPO)).toHaveLength(1);
    expect(
      parseGhPullRequests([pr({ url: 'https://github.com/marc/cc-setup/issues/12' })], REPO),
    ).toEqual([]);
  });
});

describe('parseGhIssues / parseGhPullRequests', () => {
  it('maps valid issues', () => {
    expect(parseGhIssues([issue()], REPO)).toEqual([
      {
        kind: 'issue',
        number: 7,
        title: 'Title',
        url: 'https://github.com/marc/cc-setup/issues/7',
        checks: 'none',
        updatedAt: '2026-12-07T10:00:00Z',
      },
    ]);
  });

  it('maps valid PRs with draft flag and checks', () => {
    const [item] = parseGhPullRequests(
      [pr({ statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] })],
      REPO,
    );
    expect(item).toMatchObject({ kind: 'pr', number: 12, isDraft: true, checks: 'success' });
  });

  it('omits isDraft when it is not a boolean', () => {
    const [item] = parseGhPullRequests([pr({ isDraft: 'yes' })], REPO);
    expect(item).not.toHaveProperty('isDraft');
  });

  it('returns [] for non-array input', () => {
    for (const input of [null, undefined, {}, 'x', 5]) {
      expect(parseGhIssues(input, REPO)).toEqual([]);
      expect(parseGhPullRequests(input, REPO)).toEqual([]);
    }
  });

  it('drops invalid entries', () => {
    const bad = [
      null,
      'x',
      [],
      issue({ number: 0 }),
      issue({ number: -1 }),
      issue({ number: 1.5 }),
      issue({ number: '7' }),
      issue({ number: Number.MAX_SAFE_INTEGER + 1 }),
      issue({ title: undefined }),
      issue({ title: 5 }),
      issue({ title: '\u0007‮' }),
      issue({ url: undefined }),
      issue({ updatedAt: 'yesterday' }),
      issue({ updatedAt: '2026-13-45T99:00:00Z' }),
      issue({ updatedAt: 5 }),
    ];
    expect(parseGhIssues(bad, REPO)).toEqual([]);
  });

  it('accepts safe integers up to MAX_SAFE_INTEGER', () => {
    const n = Number.MAX_SAFE_INTEGER;
    const url = `https://github.com/marc/cc-setup/issues/${String(n)}`;
    expect(parseGhIssues([issue({ number: n, url })], REPO)).toHaveLength(1);
  });

  it('truncates titles to 300 characters', () => {
    const [item] = parseGhIssues([issue({ title: 'x'.repeat(1000) })], REPO);
    expect(item?.title).toHaveLength(300);
  });

  it('does not split surrogate pairs when truncating', () => {
    const [item] = parseGhIssues([issue({ title: '😀'.repeat(400) })], REPO);
    expect(Array.from(item?.title ?? '')).toHaveLength(300);
  });

  it('limits to 200 entries', () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      issue({ number: i + 1, url: `https://github.com/marc/cc-setup/issues/${String(i + 1)}` }),
    );
    expect(parseGhIssues(many, REPO)).toHaveLength(200);
  });

  it('does not copy additional fields (I-4)', () => {
    const extra = { body: 'secret', author: { login: 'x', email: 'a@b.c' }, assignees: [] };
    const [i] = parseGhIssues([issue(extra)], REPO);
    const [p] = parseGhPullRequests([pr(extra)], REPO);
    for (const item of [i, p]) {
      expect(Object.keys(item ?? {}).sort()).not.toEqual(expect.arrayContaining(['body']));
      expect(JSON.stringify(item)).not.toMatch(/secret|author|email|assignees|labels|headRefName/);
    }
  });

  it('handles 1 MB titles within 100 ms (D-5)', () => {
    const start = performance.now();
    parseGhIssues([issue({ title: 'a\u0007'.repeat(500_000) })], REPO);
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe('sanitizeDisplayText (T-2)', () => {
  it('removes C0, C1 and bidi control characters', () => {
    const dirty = 'a\u0000b\u001fc\u007fd\u0085e\u009ff‎g‏h‪i‮j⁦k⁩l';
    expect(sanitizeDisplayText(dirty, 300)).toBe('abcdefghijkl');
  });
  it('removes control characters before truncating', () => {
    expect(sanitizeDisplayText('‮'.repeat(1000) + 'x'.repeat(10), 300)).toBe('x'.repeat(10));
  });
  it('keeps ordinary text, umlauts and emoji', () => {
    expect(sanitizeDisplayText('Größe 😀 – ok', 300)).toBe('Größe 😀 – ok');
  });
  it('applies to parsed titles', () => {
    const [item] = parseGhIssues([issue({ title: 'Fix ‮evil‬\n bug' })], REPO);
    expect(item?.title).toBe('Fix evil bug');
  });
});

describe('summarizeChecks', () => {
  const done = (conclusion: string): object => ({ status: 'COMPLETED', conclusion });
  it('returns none for empty or invalid input', () => {
    expect(summarizeChecks([])).toBe('none');
    expect(summarizeChecks(null)).toBe('none');
    expect(summarizeChecks('x')).toBe('none');
  });
  it('returns success when all are successful, neutral or skipped', () => {
    expect(summarizeChecks([done('SUCCESS'), done('NEUTRAL'), done('SKIPPED')])).toBe('success');
    expect(summarizeChecks([{ state: 'SUCCESS' }])).toBe('success');
  });
  it.each(['FAILURE', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED'])('fails on %s', (c) => {
    expect(summarizeChecks([done('SUCCESS'), done(c)])).toBe('failure');
  });
  it('fails on status contexts with FAILURE or ERROR', () => {
    expect(summarizeChecks([{ state: 'FAILURE' }])).toBe('failure');
    expect(summarizeChecks([{ state: 'ERROR' }])).toBe('failure');
  });
  it('returns pending when something is running', () => {
    expect(summarizeChecks([done('SUCCESS'), { status: 'IN_PROGRESS', conclusion: '' }])).toBe(
      'pending',
    );
    expect(summarizeChecks([{ status: 'QUEUED' }])).toBe('pending');
    expect(summarizeChecks([{ state: 'PENDING' }])).toBe('pending');
  });
  it('prefers failure over pending', () => {
    expect(summarizeChecks([{ status: 'IN_PROGRESS' }, done('FAILURE')])).toBe('failure');
  });
  it('never reports success for unknown entries', () => {
    expect(summarizeChecks([null])).toBe('pending');
    expect(summarizeChecks([{ foo: 1 }])).toBe('pending');
  });
});

describe('issueNumberFromBranch', () => {
  it.each([
    ['feat/9-dashboard-shared-types', 9],
    ['fix/123-x', 123],
    ['docs/4-a.b_c', 4],
    ['chore/10-y', 10],
    ['test/1-z', 1],
  ])('extracts from %s', (branch, nr) => {
    expect(issueNumberFromBranch(branch)).toBe(nr);
  });
  it.each([
    'main',
    'feat/x-9',
    'feat/9',
    'feat/9-',
    'feature/9-x',
    'feat/0-x',
    'feat/09-x',
    'feat/12345678901-x',
    'worktree-agent-abc',
    'a/feat/9-x',
    'feat/9-x\nfoo',
    '',
  ])('returns null for %j', (branch) => {
    expect(issueNumberFromBranch(branch)).toBeNull();
  });
  it('returns null for branches over 255 characters, quickly (D-5)', () => {
    const start = performance.now();
    expect(issueNumberFromBranch('feat/9-' + 'a'.repeat(300))).toBeNull();
    expect(issueNumberFromBranch('feat/9-' + 'a'.repeat(1_000_000))).toBeNull();
    expect(performance.now() - start).toBeLessThan(100);
  });
});
