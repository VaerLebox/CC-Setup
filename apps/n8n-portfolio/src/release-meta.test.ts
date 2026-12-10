import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkJsonTexts } from './check.js';
import { parseWorkflowMeta } from './parse.js';

const workflowsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'workflows');
const slugs = fs.readdirSync(workflowsDir);

describe('release v1.0.0 meta files', () => {
  it('contains one workflow per thesis prototype', () => {
    expect(slugs).toHaveLength(2);
  });

  it.each(slugs)('%s has a valid meta.json without findings', (slug) => {
    const json: unknown = JSON.parse(
      fs.readFileSync(path.join(workflowsDir, slug, 'meta.json'), 'utf8'),
    );
    const meta = parseWorkflowMeta(json, slug);
    expect(meta.origin).toBe('thesis');
    expect(checkJsonTexts(meta, new Set())).toEqual([]);
  });
});
