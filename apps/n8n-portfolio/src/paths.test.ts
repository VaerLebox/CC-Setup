import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PortfolioInputError } from './guards.js';
import { workflowFilePath } from './paths.js';

const root = path.resolve('/srv/pkg');

describe('workflowFilePath', () => {
  it('returns a path below <root>/workflows/<slug>/', () => {
    expect(workflowFilePath(root, 'demo-one', 'workflow.json')).toBe(
      path.join(root, 'workflows', 'demo-one', 'workflow.json'),
    );
  });

  it('sanitizes the file name (no traversal, no reserved names)', () => {
    expect(workflowFilePath(root, 'demo-one', '../../etc/passwd')).toBe(
      path.join(root, 'workflows', 'demo-one', 'passwd'),
    );
    expect(workflowFilePath(root, 'demo-one', 'C:\\x\\..\\meta.json')).toBe(
      path.join(root, 'workflows', 'demo-one', 'meta.json'),
    );
    expect(workflowFilePath(root, 'demo-one', 'nul.json')).toBe(
      path.join(root, 'workflows', 'demo-one', '_nul.json'),
    );
  });

  it.each(['', '..', '../x', 'a/b', 'A', 'a--b', 'x'.repeat(61)])('rejects slug %j', (slug) => {
    expect(() => workflowFilePath(root, slug, 'workflow.json')).toThrow(PortfolioInputError);
  });
});
