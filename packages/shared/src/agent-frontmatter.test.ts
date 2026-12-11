import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgentFrontmatter } from './index.js';

// Echte Agentendateien, nur lesend (kein Kopieren, damit nichts veraltet).
const AGENT_DIR = join(import.meta.dirname, '../../../.claude/agents');
const agentFiles = readdirSync(AGENT_DIR).filter((file) => file.endsWith('.md'));

const doc = (fields: string): string => `---\n${fields}\n---\n\nBody`;

describe('parseAgentFrontmatter with real agent files', () => {
  it('finds at least one agent file', () => {
    expect(agentFiles.length).toBeGreaterThanOrEqual(1);
  });

  it.each(agentFiles)('parses %s', (file) => {
    const agent = parseAgentFrontmatter(readFileSync(join(AGENT_DIR, file), 'utf8'));
    expect(agent).not.toBeNull();
    expect(`${agent?.name ?? ''}.md`).toBe(file);
    expect(agent?.description.length).toBeGreaterThan(0);
    expect(agent?.description.length).toBeLessThanOrEqual(500);
    expect(agent).not.toHaveProperty('hooks');
    expect(agent).not.toHaveProperty('tools');
  });
});

describe('agent rules and issue templates', () => {
  const read = (file: string): string => readFileSync(join(AGENT_DIR, file), 'utf8');

  it.each(['backend', 'frontend', 'mobile', 'n8n', 'devops', 'test-engineer'])(
    '%s has pre-push checklist and lean final report rule',
    (name) => {
      const text = read(`${name}.md`);
      expect(text).toContain('ReDoS');
      expect(text).toContain('path.join');
      expect(text).toContain('Windows-CI');
      expect(text).toContain('Abschlussbericht nennt PR-Link, Abweichungen vom Issue');
      expect(text).toContain('Testdatei');
      expect(text).toContain('Testname');
      expect(text).toContain('gh pr diff');
      expect(text).toContain('Stop-Hook');
    },
  );

  it.each(['reviewer', 'security'])('%s works isolated and reads re-review diffs only', (name) => {
    const text = read(`${name}.md`);
    expect(text).toContain('git checkout');
    expect(text).toContain('git diff <alt>..<neu>');
    expect(text).toContain('nicht ausgeführt');
  });

  it.each(['moderator', 'architect'])('%s points to the task issue template', (name) => {
    const text = read(`${name}.md`);
    expect(text).toContain('.github/ISSUE_TEMPLATE/task.yml');
    expect(text).toContain('Überschriften');
  });

  it('moderator requires old..new SHAs and worktree cleanup', () => {
    const text = read('moderator.md');
    expect(text).toContain('<alte-sha>..<neue-sha>');
    expect(text).toContain('git worktree prune');
  });
});

describe('issue templates', () => {
  const template = (file: string): string =>
    readFileSync(join(AGENT_DIR, '../../.github/ISSUE_TEMPLATE', file), 'utf8');

  it.each([
    ['task.yml', ['goal', 'acceptance', 'edge-cases', 'windows', 'security']],
    ['release.yml', ['release']],
  ])('%s has the required field ids', (file, ids) => {
    const text = template(file);
    expect(text).toMatch(/^name: \S/m);
    expect(text).toMatch(/^body:\n {2}- type: /m);
    expect(text).not.toContain('\t');
    for (const id of ids) expect(text).toMatch(new RegExp(`^ {4}id: ${id}$`, 'm'));
  });

  it('keeps the release checklist out of the task template', () => {
    expect(template('task.yml')).not.toContain('Dry-Run');
    expect(template('release.yml')).toContain('Dry-Run');
  });
});

describe('parseAgentFrontmatter with synthetic examples', () => {
  it('reads model and color and skips nested hooks', () => {
    const md = [
      '---',
      'name: demo',
      'description: Does demo things',
      'tools: Read, Bash',
      'model: sonnet',
      'color: green',
      'hooks:',
      '  Stop:',
      '    - hooks:',
      '        - type: command',
      '          command: "echo hi"',
      '---',
      '',
      '# Body',
    ].join('\n');
    expect(parseAgentFrontmatter(md)).toEqual({
      name: 'demo',
      description: 'Does demo things',
      model: 'sonnet',
      color: 'green',
    });
  });

  it('works for a minimal file', () => {
    expect(parseAgentFrontmatter(doc('name: min\ndescription: x'))).toEqual({
      name: 'min',
      description: 'x',
    });
  });
});

describe('parseAgentFrontmatter', () => {
  it('ignores nested fields', () => {
    const agent = parseAgentFrontmatter(
      doc('name: a\ndescription: d\nhooks:\n  Stop:\n    - name: evil\n      description: x'),
    );
    expect(agent).toEqual({ name: 'a', description: 'd' });
  });

  it.each(['name : evil', 'name\t: evil', '"name": evil', "'name': evil", '"description" : evil'])(
    'rejects key variant %s',
    (variant) => {
      expect(parseAgentFrontmatter(doc(`name: backend\ndescription: d\n${variant}`))).toBeNull();
    },
  );

  it('rejects the duplicate-name example from the issue', () => {
    expect(
      parseAgentFrontmatter('---\nname: backend\ndescription: d\nname : evil\n---'),
    ).toBeNull();
  });

  it('supports quotes and CRLF', () => {
    expect(parseAgentFrontmatter('---\r\nname: "a"\r\ndescription: \'hi\'\r\n---\r\n')).toEqual({
      name: 'a',
      description: 'hi',
    });
  });

  it('returns null without frontmatter or with unclosed frontmatter', () => {
    expect(parseAgentFrontmatter('# Title')).toBeNull();
    expect(parseAgentFrontmatter('---\nname: a\ndescription: d\n')).toBeNull();
  });

  it.each(['A', '1a', 'a_b', '', 'a'.repeat(41), '../x'])('rejects name %j', (name) => {
    expect(parseAgentFrontmatter(doc(`name: ${name}\ndescription: d`))).toBeNull();
  });

  it('accepts a 40-character name', () => {
    expect(parseAgentFrontmatter(doc(`name: ${'a'.repeat(40)}\ndescription: d`))).not.toBeNull();
  });

  it('returns null for missing or empty description or missing name', () => {
    expect(parseAgentFrontmatter(doc('name: a'))).toBeNull();
    expect(parseAgentFrontmatter(doc('name: a\ndescription:   '))).toBeNull();
    expect(parseAgentFrontmatter(doc('description: d'))).toBeNull();
  });

  it('truncates description to 500 characters', () => {
    const agent = parseAgentFrontmatter(doc(`name: a\ndescription: ${'x'.repeat(900)}`));
    expect(agent?.description).toHaveLength(500);
  });

  it('only accepts colors from the fixed list', () => {
    expect(parseAgentFrontmatter(doc('name: a\ndescription: d\ncolor: cyan'))?.color).toBe('cyan');
    const bad = parseAgentFrontmatter(doc('name: a\ndescription: d\ncolor: <script>'));
    expect(bad).toEqual({ name: 'a', description: 'd' });
  });

  it('only accepts well-formed models', () => {
    expect(parseAgentFrontmatter(doc('name: a\ndescription: d\nmodel: claude-3.5'))?.model).toBe(
      'claude-3.5',
    );
    for (const model of ['Opus X', 'a'.repeat(41), '']) {
      expect(parseAgentFrontmatter(doc(`name: a\ndescription: d\nmodel: ${model}`))).toEqual({
        name: 'a',
        description: 'd',
      });
    }
  });

  it('strips control, bidi and invisible characters from the description', () => {
    const agent = parseAgentFrontmatter(
      doc('name: a\ndescription: he\u0007ll\u202Eo\u200B\u00AD\uFEFF'),
    );
    expect(agent?.description).toBe('hello');
  });

  it('returns null if the description only consists of invisible characters', () => {
    expect(parseAgentFrontmatter(doc('name: a\ndescription: \u200B\u202E'))).toBeNull();
  });

  it('returns null for duplicate top-level keys', () => {
    expect(parseAgentFrontmatter(doc('name: a\nname: evil\ndescription: d'))).toBeNull();
    expect(parseAgentFrontmatter(doc('name: a\ndescription: d\ndescription: e'))).toBeNull();
  });

  it.each(['>', '>-', '|', '|-', '>+', '|2'])('returns null for block scalar %s', (marker) => {
    expect(parseAgentFrontmatter(doc(`name: a\ndescription: ${marker}\n  text`))).toBeNull();
  });

  it('keeps ordinary values that merely contain > or |', () => {
    expect(parseAgentFrontmatter(doc('name: a\ndescription: a > b | c'))?.description).toBe(
      'a > b | c',
    );
  });

  it('parses a file of exactly 64 KB and rejects 64 KB + 1', () => {
    const base = doc('name: a\ndescription: ').length;
    const exact = doc(`name: a\ndescription: ${'x'.repeat(65_536 - base)}`);
    expect(exact).toHaveLength(65_536);
    expect(parseAgentFrontmatter(exact)).toMatchObject({ name: 'a' });
    const over = doc(`name: a\ndescription: ${'x'.repeat(65_537 - base)}`);
    expect(over).toHaveLength(65_537);
    expect(parseAgentFrontmatter(over)).toBeNull();
  });

  it('returns null for a 1 MB input', () => {
    expect(parseAgentFrontmatter(doc(`name: a\ndescription: ${'x'.repeat(1_000_000)}`))).toBeNull();
  });

  it('returns null if the frontmatter is not closed within 200 lines', () => {
    const input = `---\nname: a\ndescription: d\n${'x: y\n'.repeat(12_000)}---\n`;
    expect(input.length).toBeLessThan(65_536);
    expect(parseAgentFrontmatter(input)).toBeNull();
  });
});

describe('parseAgentFrontmatter obfuscated keys and line breaks', () => {
  it.each([
    ['escaped quoted key', '"n\\x61me": evil\nname: a\ndescription: d'],
    ['single-quoted key', "'name': evil\nname: a\ndescription: d"],
    ['explicit key', '? name\n: evil\nname: a\ndescription: d'],
  ])('returns null for %s', (_label, fields) => {
    expect(parseAgentFrontmatter(doc(fields))).toBeNull();
  });

  it.each([
    ['lone CR', '\r'],
    ['NEL', '\u0085'],
    ['LS', '\u2028'],
    ['PS', '\u2029'],
  ])('returns null for %s inside a line', (_label, br) => {
    expect(parseAgentFrontmatter(doc(`name: a\ndescription: d${br}name: evil`))).toBeNull();
  });
});
