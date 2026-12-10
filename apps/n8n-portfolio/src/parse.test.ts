import { describe, expect, it } from 'vitest';
import { PortfolioInputError } from './guards.js';
import { isValidSlug, parsePortfolioManifest, parseWorkflowMeta } from './parse.js';

const manifest = {
  version: '1.0.0',
  workflows: ['demo-one', 'demo-two'],
};

const meta = {
  slug: 'demo-one',
  requiredCredentials: ['openAiApi'],
  origin: 'new',
  allowedValues: [
    {
      path: 'nodes[0].parameters.url',
      value: 'https://api.example.com',
      reason: 'Public demo API',
    },
  ],
};

function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

describe('isValidSlug', () => {
  it.each(['a', 'demo-one', 'a1-b2-c3', 'x'.repeat(60)])('accepts %s', (slug) => {
    expect(isValidSlug(slug)).toBe(true);
  });
  it.each(['', 'Demo', 'a--b', '-a', 'a-', 'a_b', 'a b', '../x', 'x'.repeat(61), 'ä', 5, null])(
    'rejects %j',
    (slug) => {
      expect(isValidSlug(slug)).toBe(false);
    },
  );
});

describe('parsePortfolioManifest', () => {
  it('accepts a valid manifest', () => {
    expect(parsePortfolioManifest(manifest)).toEqual(manifest);
  });

  it.each([null, 'x', 1, [], undefined])('rejects non-object %j', (input) => {
    expect(() => parsePortfolioManifest(input)).toThrow(PortfolioInputError);
  });

  it('rejects unknown keys, including __proto__ from JSON', () => {
    expect(() => parsePortfolioManifest({ ...manifest, extra: 1 })).toThrow(/unknown fields/);
    const crafted: unknown = JSON.parse('{"version":"1.0.0","workflows":[],"__proto__":{"x":1}}');
    expect(() => parsePortfolioManifest(crafted)).toThrow(/unknown fields/);
  });

  it.each(['version', 'workflows'])('requires %s', (key) => {
    expect(() => parsePortfolioManifest(without(manifest, key))).toThrow(PortfolioInputError);
  });

  it.each(['1', '1.0', 'v1.0.0', '01.0.0', '1.0.0-', '1.0.0 ', ' ', ''])(
    'rejects version %j',
    (version) => {
      expect(() => parsePortfolioManifest({ ...manifest, version })).toThrow(PortfolioInputError);
    },
  );

  it.each(['1.2.3', '0.0.1-alpha.1', '1.0.0+build.5', '2.0.0-rc.1+sha.abc'])(
    'accepts version %s',
    (version) => {
      expect(parsePortfolioManifest({ ...manifest, version }).version).toBe(version);
    },
  );

  it('rejects the fields of the old site layout as unknown', () => {
    for (const key of ['title', 'introEn', 'summaryDe']) {
      expect(() => parsePortfolioManifest({ ...manifest, [key]: 'x' })).toThrow(/unknown fields/);
    }
  });

  it('accepts 1 to 4 workflows and rejects none or more', () => {
    expect(() => parsePortfolioManifest({ ...manifest, workflows: [] })).toThrow(
      /needs at least 1 entry/,
    );
    expect(parsePortfolioManifest({ ...manifest, workflows: ['a'] }).workflows).toEqual(['a']);
    const four = ['a', 'b', 'c', 'd'];
    expect(parsePortfolioManifest({ ...manifest, workflows: four }).workflows).toEqual(four);
    expect(() => parsePortfolioManifest({ ...manifest, workflows: [...four, 'e'] })).toThrow(
      /more than 4/,
    );
  });

  it('rejects wrong types, blank texts and bad workflow lists', () => {
    expect(() => parsePortfolioManifest({ ...manifest, version: 5 })).toThrow(PortfolioInputError);
    expect(() => parsePortfolioManifest({ ...manifest, version: '   ' })).toThrow(
      PortfolioInputError,
    );
    expect(() => parsePortfolioManifest({ ...manifest, workflows: 'demo' })).toThrow(/array/);
    expect(() => parsePortfolioManifest({ ...manifest, workflows: ['Bad Slug'] })).toThrow(/slugs/);
    expect(() => parsePortfolioManifest({ ...manifest, workflows: ['a', 'a'] })).toThrow(
      /duplicates/,
    );
  });

  it('does not echo input values in error messages', () => {
    expect(() => parsePortfolioManifest({ ...manifest, version: 'FAKE-SECRET-VALUE' })).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('FAKE-SECRET') as string,
      }) as Error,
    );
  });
});

describe('parseWorkflowMeta', () => {
  it('accepts valid meta and the matching folder name', () => {
    expect(parseWorkflowMeta(meta)).toEqual(meta);
    expect(parseWorkflowMeta(meta, 'demo-one')).toEqual(meta);
  });

  it('rejects a slug that differs from the folder name', () => {
    expect(() => parseWorkflowMeta(meta, 'other')).toThrow(/folder name/);
  });

  it.each(['Demo', 'a--b', '../x', 'x'.repeat(61), '', 5])('rejects slug %j', (slug) => {
    expect(() => parseWorkflowMeta({ ...meta, slug })).toThrow(PortfolioInputError);
  });

  it.each([null, 'x', [], 3])('rejects non-object %j', (input) => {
    expect(() => parseWorkflowMeta(input)).toThrow(PortfolioInputError);
  });

  it('rejects unknown keys at top level and in allowedValues entries', () => {
    expect(() => parseWorkflowMeta({ ...meta, extra: true })).toThrow(/unknown fields/);
    expect(() =>
      parseWorkflowMeta({
        ...meta,
        allowedValues: [{ path: 'p', value: 'v', reason: 'r', more: 1 }],
      }),
    ).toThrow(/unknown fields/);
  });

  it.each(['slug', 'requiredCredentials', 'origin', 'allowedValues'])('requires %s', (key) => {
    expect(() => parseWorkflowMeta(without(meta, key))).toThrow(PortfolioInputError);
  });

  it('rejects the fields of the old site layout as unknown', () => {
    for (const key of ['title', 'summary', 'problem', 'solution', 'steps', 'setup']) {
      expect(() => parseWorkflowMeta({ ...meta, [key]: 'x' })).toThrow(/unknown fields/);
    }
  });

  it('validates origin, lists and credential types', () => {
    expect(() => parseWorkflowMeta({ ...meta, origin: 'other' })).toThrow(/origin/);
    expect(() => parseWorkflowMeta({ ...meta, requiredCredentials: 'x' })).toThrow(/array/);
    expect(() => parseWorkflowMeta({ ...meta, requiredCredentials: ['bad type!'] })).toThrow(
      /credential/,
    );
    expect(() => parseWorkflowMeta({ ...meta, requiredCredentials: [3] })).toThrow(/credential/);
  });

  it('validates allowedValues entries', () => {
    expect(() => parseWorkflowMeta({ ...meta, allowedValues: ['x'] })).toThrow(/object/);
    expect(() =>
      parseWorkflowMeta({ ...meta, allowedValues: [{ path: 'p', value: 'v', reason: '' }] }),
    ).toThrow(/reason/);
    expect(() =>
      parseWorkflowMeta({ ...meta, allowedValues: [{ path: 'p', value: 'v' }] }),
    ).toThrow(/reason/);
  });

  it('allows empty lists', () => {
    const empty = { ...meta, requiredCredentials: [], allowedValues: [] };
    expect(parseWorkflowMeta(empty)).toEqual(empty);
  });
});
