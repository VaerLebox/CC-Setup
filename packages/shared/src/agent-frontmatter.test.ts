import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgentFrontmatter } from './index.js';

const FIXTURE_DIR = join(import.meta.dirname, 'fixtures', 'agents');
const fixtures = readdirSync(FIXTURE_DIR).filter((file) => file.endsWith('.md'));

const doc = (fields: string): string => `---\n${fields}\n---\n\nBody`;

describe('parseAgentFrontmatter with real agent files', () => {
  it('has all 9 agent files as fixtures', () => {
    expect(fixtures).toHaveLength(9);
  });

  it.each(fixtures)('parses %s', (file) => {
    const agent = parseAgentFrontmatter(readFileSync(join(FIXTURE_DIR, file), 'utf8'));
    expect(agent).not.toBeNull();
    expect(`${agent?.name ?? ''}.md`).toBe(file);
    expect(agent?.description.length).toBeGreaterThan(0);
    expect(agent?.description.length).toBeLessThanOrEqual(500);
    expect(agent).not.toHaveProperty('hooks');
    expect(agent).not.toHaveProperty('tools');
  });

  it('reads model and color of the backend agent', () => {
    const agent = parseAgentFrontmatter(readFileSync(join(FIXTURE_DIR, 'backend.md'), 'utf8'));
    expect(agent).toMatchObject({ name: 'backend', model: 'sonnet', color: 'green' });
  });
});

describe('parseAgentFrontmatter', () => {
  it('ignores nested fields', () => {
    const agent = parseAgentFrontmatter(
      doc('name: a\ndescription: d\nhooks:\n  Stop:\n    - name: evil\n      description: x'),
    );
    expect(agent).toEqual({ name: 'a', description: 'd' });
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

  it('strips control characters from the description', () => {
    const agent = parseAgentFrontmatter(doc('name: a\ndescription: he\u0007l\u0085lo'));
    expect(agent?.description).toBe('hello');
  });

  it('returns null for input over 64 KB, quickly', () => {
    const huge = doc(`name: a\ndescription: ${'x'.repeat(1_000_000)}`);
    const start = performance.now();
    expect(parseAgentFrontmatter(huge)).toBeNull();
    expect(performance.now() - start).toBeLessThan(100);
  });

  it('is fast on many-line input just below the limit', () => {
    const input = `---\nname: a\ndescription: d\n${'x: y\n'.repeat(12_000)}---\n`;
    const start = performance.now();
    parseAgentFrontmatter(input);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
