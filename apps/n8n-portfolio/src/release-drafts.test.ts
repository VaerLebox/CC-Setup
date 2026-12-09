import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkJsonTexts } from './check.js';
import { parseWorkflowMeta } from './parse.js';

const draftDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'release-drafts',
  'v1.0.0',
);
const files = fs.readdirSync(draftDir).filter((name) => name.endsWith('.meta.json'));

describe('release drafts v1.0.0', () => {
  it('contains one draft per thesis prototype', () => {
    expect(files).toHaveLength(2);
  });

  it.each(files)('%s is a valid meta.json without findings', (file) => {
    const json: unknown = JSON.parse(fs.readFileSync(path.join(draftDir, file), 'utf8'));
    const meta = parseWorkflowMeta(json, file.replace('.meta.json', ''));
    expect(meta.origin).toBe('thesis');
    expect(checkJsonTexts(meta, new Set())).toEqual([]);
  });
});
