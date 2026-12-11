import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkJsonTexts } from './check.js';
import { parseWorkflowMeta } from './parse.js';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = path.join(packageDir, 'workflows');
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'portfolio.json'), 'utf8')) as {
  workflows: string[];
};
const slugs = manifest.workflows;
// Workflows built for the showcase itself (not taken from the thesis) have origin "new".
const newOrigins = new Set(['contact-request-intake-via-webhook', 'overdue-invoice-reminders']);
const folders = fs
  .readdirSync(workflowsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

describe('release meta files', () => {
  it('lists every workflow folder in portfolio.json and vice versa', () => {
    expect(slugs.length).toBeGreaterThan(0);
    expect([...folders].sort()).toEqual([...slugs].sort());
  });

  it.each(slugs)('%s has a valid meta.json without findings', (slug) => {
    const json: unknown = JSON.parse(
      fs.readFileSync(path.join(workflowsDir, slug, 'meta.json'), 'utf8'),
    );
    const meta = parseWorkflowMeta(json, slug);
    expect(meta.origin).toBe(newOrigins.has(slug) ? 'new' : 'thesis');
    expect(checkJsonTexts(meta, new Set())).toEqual([]);
  });
});
