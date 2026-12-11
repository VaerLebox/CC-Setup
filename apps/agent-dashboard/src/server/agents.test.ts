import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_AGENT_FILES, MAX_AGENT_FILE_BYTES, readAgents } from './agents.js';

let root: string;
let dir: string;

const agentFile = (name: string) => `---\nname: ${name}\ndescription: Role of ${name}\n---\nbody\n`;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'agents-'));
  dir = path.join(root, '.claude', 'agents');
  await mkdir(dir, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('readAgents', () => {
  it('reads valid agent files via the frontmatter parser, sorted', async () => {
    await writeFile(path.join(dir, 'b.md'), agentFile('b'));
    await writeFile(path.join(dir, 'a.md'), agentFile('a'));
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['a', 'b']);
  });

  it('(T-7) ignores invalid file names and files without valid frontmatter', async () => {
    await writeFile(path.join(dir, 'Bad.md'), agentFile('bad'));
    await writeFile(path.join(dir, '1x.md'), agentFile('x'));
    await writeFile(path.join(dir, 'a.txt'), agentFile('a'));
    await writeFile(path.join(dir, 'nofront.md'), 'no frontmatter');
    await writeFile(path.join(dir, 'ok.md'), agentFile('ok'));
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['ok']);
  });

  it('(T-7) skips files over 64 KB', async () => {
    await writeFile(path.join(dir, 'big.md'), agentFile('big') + 'x'.repeat(MAX_AGENT_FILE_BYTES));
    await writeFile(path.join(dir, 'ok.md'), agentFile('ok'));
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['ok']);
  });

  it('(T-7) does not follow symlinks', async () => {
    const target = path.join(root, 'target.txt');
    await writeFile(target, agentFile('linked'));
    try {
      await symlink(target, path.join(dir, 'linked.md'));
    } catch {
      return; // Symlinks können unter Windows ohne Rechte fehlen
    }
    await writeFile(path.join(dir, 'ok.md'), agentFile('ok'));
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['ok']);
  });

  it('(T-7) reads at most 50 agent files', async () => {
    for (let i = 0; i < MAX_AGENT_FILES + 5; i++) {
      const name = `a${String(i).padStart(2, '0')}`;
      await writeFile(path.join(dir, `${name}.md`), agentFile(name));
    }
    expect(await readAgents(root)).toHaveLength(MAX_AGENT_FILES);
  });

  it('returns an empty list for an empty agents folder', async () => {
    expect(await readAgents(root)).toEqual([]);
  });

  it('(T-7) ignores directories named like agent files and uppercase extensions', async () => {
    await mkdir(path.join(dir, 'folder.md'));
    await writeFile(path.join(dir, 'upper.MD'), agentFile('upper'));
    await writeFile(path.join(dir, 'UPPER.md'), agentFile('upper'));
    await writeFile(path.join(dir, 'a b.md'), agentFile('ab'));
    await writeFile(path.join(dir, '..md'), agentFile('dots'));
    await writeFile(path.join(dir, `${'a'.repeat(41)}.md`), agentFile('long'));
    await writeFile(path.join(dir, `${'a'.repeat(40)}.md`), agentFile('a'.repeat(40)));
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['a'.repeat(40)]);
  });

  it('(T-7) accepts a file of exactly 64 KB', async () => {
    const head = agentFile('edge');
    await writeFile(
      path.join(dir, 'edge.md'),
      head + 'x'.repeat(MAX_AGENT_FILE_BYTES - head.length),
    );
    expect((await readAgents(root)).map((a) => a.name)).toEqual(['edge']);
  });

  it('(T-7) does not follow a symlinked agents file even to a valid .md target', async () => {
    const target = path.join(root, 'outside.md');
    await writeFile(target, agentFile('outside'));
    try {
      await symlink(target, path.join(dir, 'link.md'));
    } catch {
      return;
    }
    expect(await readAgents(root)).toEqual([]);
  });

  it('rejects (without partial results) when a file cannot be read', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    const file = path.join(dir, 'locked.md');
    await writeFile(file, agentFile('locked'));
    await chmod(file, 0o000);
    await expect(readAgents(root)).rejects.toThrow();
    await chmod(file, 0o600);
  });

  it('rejects when the agents folder is missing', async () => {
    await expect(readAgents(path.join(root, 'nope'))).rejects.toThrow();
  });
});
