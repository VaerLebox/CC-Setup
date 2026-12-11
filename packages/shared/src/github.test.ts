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
import { parsePullRequestEntries } from './github.js';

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
    'https://github.com/marc/other/../cc-setup/issues/7',
    'https://github.com/marc/cc-setup/issues/../issues/7',
    'https://:@github.com/marc/cc-setup/issues/7',
    'https://github.com\\marc\\cc-setup\\issues\\7',
    'https:\\\\github.com\\marc\\cc-setup\\issues\\7',
    'https:github.com/marc/cc-setup/issues/7',
    'https://\uFF47\uFF49\uFF54\uFF48\uFF55\uFF42.com/marc/cc-setup/issues/7',
    'HTTPS://github.com/marc/cc-setup/issues/7',
    'HTTPS://GITHUB.COM/marc/cc-setup/issues/7',
    'https://GitHub.com/marc/cc-setup/issues/7',
    'https://github.com:443/marc/cc-setup/issues/7',
    'https://github.com/marc/cc-setup/issues/7?',
    'https://github.com/marc/cc-setup/issues/7#',
    ' https://github.com/marc/cc-setup/issues/7',
    'https://github.com/marc/cc-setup/issues/7 ',
    'https://github.com/marc/cc-setup/issues/7\n',
    '\thttps://github.com/marc/cc-setup/issues/7',
    'https://github.com/marc/cc-setup/iss\tues/7',
    'https://github.com/marc/cc-se\ntup/issues/7',
    'https://github.com/marc/cc-setup/Issues/7',
  ])('rejects %j', (url) => {
    expect(isGithubItemUrl(url, REPO, 'issue', 7)).toBe(false);
  });
  it('compares owner and repo case-insensitively, the rest exactly', () => {
    expect(isGithubItemUrl('https://github.com/Marc/CC-Setup/issues/7', REPO, 'issue', 7)).toBe(
      true,
    );
    expect(isGithubItemUrl(ok, 'MARC/CC-Setup', 'issue', 7)).toBe(true);
    expect(isGithubItemUrl('https://github.com/Marc/CC-Setup/ISSUES/7', REPO, 'issue', 7)).toBe(
      false,
    );
    expect(isGithubItemUrl('https://github.com/marc/cc-setup2/issues/7', REPO, 'issue', 7)).toBe(
      false,
    );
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
      issue({ title: '\u0007\u202E' }),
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

  it('reduces a 1 MB title to exactly 300 characters without control characters (D-5)', () => {
    const [item] = parseGhIssues([issue({ title: 'a\u0007'.repeat(500_000) })], REPO);
    expect(item?.title).toBe('a'.repeat(300));
  });

  it('fails closed on a missing or invalid isCrossRepository (S-4)', () => {
    const withoutField = pr();
    delete withoutField['isCrossRepository'];
    const cases: Record<string, unknown>[] = [
      withoutField,
      pr({ isCrossRepository: null }),
      pr({ isCrossRepository: 'true' }),
      pr({ isCrossRepository: 'false' }),
      pr({ isCrossRepository: 1 }),
      pr({ isCrossRepository: 0 }),
      pr({ isCrossRepository: true }),
    ];
    for (const entry of cases) {
      expect(parsePullRequestEntries([entry], REPO)[0]?.isCrossRepository).toBe(true);
    }
    expect(parsePullRequestEntries([pr()], REPO)[0]?.isCrossRepository).toBe(false);
  });

  it('rejects impossible calendar dates', () => {
    for (const updatedAt of [
      '2026-02-30T10:00:00Z',
      '2026-04-31T00:00:00Z',
      '2025-02-29T00:00:00Z',
    ]) {
      expect(parseGhIssues([issue({ updatedAt })], REPO)).toEqual([]);
    }
    for (const updatedAt of ['2028-02-29T10:00:00Z', '2026-02-28T23:59:59+02:00']) {
      expect(parseGhIssues([issue({ updatedAt })], REPO)).toHaveLength(1);
    }
  });
});

describe('sanitizeDisplayText default-ignorable characters', () => {
  it.each([
    ['U+034F', '\u034F'],
    ['U+1160', '\u1160'],
    ['U+FE0F', '\uFE0F'],
    ['U+E0100', '\u{E0100}'],
    ['U+180B', '\u180B'],
    ['U+2065', '\u2065'],
  ])('removes %s', (_name, char) => {
    expect(sanitizeDisplayText(`a${char}b`, 300)).toBe('ab');
  });
});

describe('sanitizeDisplayText (T-2)', () => {
  it('removes C0, C1 and bidi control characters', () => {
    const dirty = 'a\u0000b\u001fc\u007fd\u0085e\u009ff\u200Eg\u200Fh\u202Ai\u202Ej\u2066k\u2069l';
    expect(sanitizeDisplayText(dirty, 300)).toBe('abcdefghijkl');
  });
  it('removes control characters before truncating', () => {
    expect(sanitizeDisplayText('\u202E'.repeat(1000) + 'x'.repeat(10), 300)).toBe('x'.repeat(10));
  });
  it('removes zero-width, soft hyphen, BOM, ALM, line and paragraph separators', () => {
    expect(sanitizeDisplayText('a\u061C\u200B\u200D\u00AD\uFEFF\u2028\u2029\u180Eb', 300)).toBe(
      'ab',
    );
  });
  it('returns an empty string if nothing visible is left (callers drop the entry)', () => {
    expect(sanitizeDisplayText('\u200B\u202E \u2028', 300)).toBe('');
    expect(parseGhIssues([issue({ title: '\u200B\u200D' })], REPO)).toEqual([]);
  });
  it('removes private use characters and lone surrogates', () => {
    expect(sanitizeDisplayText('a\uE000b\u{F0000}c\uD800d\uDC00e', 300)).toBe('abcde');
    expect(sanitizeDisplayText('😀', 300)).toBe('😀');
  });
  it('removes Hangul fillers and braille blank', () => {
    expect(sanitizeDisplayText('a\u115F\u3164\uFFA0\u2800b', 300)).toBe('ab');
  });
  it('drops titles that are visually empty after cleanup', () => {
    expect(sanitizeDisplayText('\u3164\u2800\uE000', 300)).toBe('');
    expect(parseGhIssues([issue({ title: '\u3164\u2800' })], REPO)).toEqual([]);
  });
  it('keeps ordinary text, umlauts and emoji', () => {
    expect(sanitizeDisplayText('Größe 😀 – ok', 300)).toBe('Größe 😀 – ok');
  });
  it('applies to parsed titles', () => {
    const [item] = parseGhIssues([issue({ title: 'Fix \u202Eevil\u202C\n bug' })], REPO);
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
  it('matches a branch of exactly 255 characters and rejects 256 (D-5)', () => {
    expect(issueNumberFromBranch('feat/9-' + 'a'.repeat(248))).toBe(9);
    expect(issueNumberFromBranch('feat/9-' + 'a'.repeat(249))).toBeNull();
    expect(issueNumberFromBranch('feat/9-' + 'a'.repeat(1_000_000))).toBeNull();
  });
});
