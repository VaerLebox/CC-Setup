import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tempDir = path.join(repoRoot, 'apps/n8n-portfolio/tmp-prettier-test/workflows/demo');

function prettierCheck(file: string) {
  return spawnSync(
    process.execPath,
    [path.join(repoRoot, 'node_modules/prettier/bin/prettier.cjs'), '--check', file],
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

afterEach(() => {
  fs.rmSync(path.join(repoRoot, 'apps/n8n-portfolio/tmp-prettier-test'), {
    recursive: true,
    force: true,
  });
});

describe('prettier and canonical workflow.json', () => {
  it('leaves a canonical workflow.json under workflows/ alone (pull output stays byte-identical)', () => {
    fs.mkdirSync(tempDir, { recursive: true });
    const file = path.join(tempDir, 'workflow.json');
    // Kanonische Form wie `pull`; Prettier würde das kurze Array einzeilig schreiben.
    fs.writeFileSync(file, `${JSON.stringify({ nodes: [], tags: ['a', 'b'] }, null, 2)}\n`);
    const result = prettierCheck(file);
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('Code style issues');
  });

  it('leaves a canonical sub-<name>.json alone as well', () => {
    fs.mkdirSync(tempDir, { recursive: true });
    const file = path.join(tempDir, 'sub-level.json');
    fs.writeFileSync(file, `${JSON.stringify({ nodes: [], tags: ['a', 'b'] }, null, 2)}\n`);
    expect(prettierCheck(file).status).toBe(0);
  });

  it('still checks other JSON files in the same folder', () => {
    fs.mkdirSync(tempDir, { recursive: true });
    const file = path.join(tempDir, 'meta.json');
    fs.writeFileSync(file, `${JSON.stringify({ tags: ['a', 'b'] }, null, 2)}\n`);
    expect(prettierCheck(file).status).not.toBe(0);
  });
});
