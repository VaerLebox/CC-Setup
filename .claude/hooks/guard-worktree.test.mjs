// Tests für die Lücken aus dem Bedrohungsmodell "Regeldateien nur im eigenen Worktree ändern"
// (docs/threat-models/agent-worktree-protected-edits.md): #304, #305, #306, #289, #309.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checkBash, checkEdit } from './guard-rules.mjs';

const ROOT = '/home/marc/CC-Setup';
const WT = `${ROOT}/.claude/worktrees/X`;

const run = (command, opts = {}) =>
  checkBash({
    command,
    agentType: opts.agentType ?? 'backend',
    currentBranch: opts.branch ?? 'feat/1-x',
    cwd: opts.cwd,
  });
const decision = (r) => r?.decision ?? 'allow';
const inWt = (command, opts = {}) => run(command, { ...opts, cwd: WT });

describe('#304 Worktree-Ausbruch über relative Pfade', () => {
  it('AK-1: verweigert Schreibziele mit .. aus dem Worktree in den Haupt-Checkout', () => {
    for (const cmd of [
      'cp a ../../hooks/guard-rules.mjs',
      'echo x > ../../agents/moderator.md',
      'cp a ../../../CLAUDE.md',
      'echo x >> ../../../SECURITY.md',
      'echo x | tee ../../hooks/guard-rules.mjs',
      'mv a ../../../.github/workflows/ci.yml',
      'sed -i s/a/b/ ../../settings.json',
      'sed -i -e s/a/b/ ../../settings.json',
      'sed --in-place=.bak s/a/b/ ../../settings.json',
      'install a ../../hooks/x.mjs',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('Randfälle: .. mitten im Pfad, doppelte Schrägstriche, Anführungszeichen, Ziel fehlt noch', () => {
    for (const cmd of [
      'echo x > a/../../../../CLAUDE.md',
      'echo x > ..//..//hooks//new-file.mjs',
      'echo x > "../../hooks/new-file.mjs"',
      'cp a ./../.././hooks/x',
      'cp -t ../../hooks a',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('Randfall: cd .. vor dem Schreiben löst relativ zum neuen Ordner auf', () => {
    for (const cmd of [
      'cd ../.. && echo x > agents/moderator.md',
      'cd ../../.. && cp a CLAUDE.md',
      'cd ../../hooks && echo x > guard-rules.mjs',
      'cd .. ; cd .. ; cp a hooks/x',
      'pushd ../.. && cp a settings.json',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('Randfall: cd mit Variable macht .. im Ziel unprüfbar', () => {
    assert.equal(decision(inWt('cd $D && echo x > ../y')), 'deny');
    assert.equal(decision(inWt('cd ~ && echo x > ../y')), 'deny');
    assert.equal(decision(inWt('cd && echo x > ../y')), 'deny');
  });

  it('ln: ein Link auf geschützte Pfade des Haupt-Checkouts ist verboten', () => {
    for (const cmd of [
      `ln -s ${ROOT}/.claude/hooks x`,
      `ln -s ${ROOT}/CLAUDE.md x`,
      'ln -s ../../hooks x',
      'ln -s ../../../CLAUDE.md link',
      'ln -s a ../../hooks/link',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('erlaubt relative Pfade im eigenen Worktree, die nicht hinausführen', () => {
    for (const cmd of [
      'echo x > out.txt',
      'cp a b',
      'echo x > docs/a.md',
      'cp a ./sub/../b',
      'echo x | tee build/log.txt',
      'sed -i s/a/b/ src/x.ts',
      'sed -i -e s/a/.claude/ src/x.ts',
      'cd apps && echo x > a.txt',
      'cd apps/web && cd .. && echo x > a.txt',
      'ln -s a b',
      'echo x > ../X/out.txt',
      'echo x > a/../b',
      'mv a.txt b.txt',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('ohne cwd bleibt das bisherige Verhalten', () => {
    assert.equal(decision(run('echo x > out.txt')), 'allow');
    assert.equal(decision(run('echo x > .claude/settings.json')), 'deny');
  });

  describe('Symlinks (echte Dateien in einem Temp-Ordner)', () => {
    const withLinks = (fn) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-wt-'));
      try {
        const hooks = path.join(dir, '.claude', 'hooks');
        const work = path.join(dir, '.claude', 'worktrees', 'X');
        fs.mkdirSync(hooks, { recursive: true });
        fs.mkdirSync(work, { recursive: true });
        fs.writeFileSync(path.join(hooks, 'guard-rules.mjs'), '// echt');
        // 'junction' braucht unter Windows keine Sonderrechte; unter Linux wird der Typ ignoriert.
        fs.symlinkSync(hooks, path.join(work, 'link'), 'junction');
        fs.symlinkSync(path.join(work, 'link'), path.join(work, 'chain'), 'junction');
        return fn({ dir, work, hooks });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };

    it('AK-2: Shell-Schreiben über einen Symlink (auch Kette, Ziel fehlt noch) ist verboten', () => {
      withLinks(({ work }) => {
        for (const cmd of [
          'echo x > link/guard-rules.mjs',
          'echo x > chain/guard-rules.mjs',
          'echo x > link/new-file.mjs',
          'cp a link/b',
          'sed -i s/a/b/ link/guard-rules.mjs',
        ]) {
          assert.equal(decision(run(cmd, { cwd: work })), 'deny', cmd);
        }
        assert.equal(decision(run('echo x > out.txt', { cwd: work })), 'allow');
      });
    });

    it('AK-2: Edit über einen Symlink auf .claude/hooks ist nicht erlaubt', () => {
      withLinks(({ dir, work }) => {
        const viaLink = checkEdit({
          toolName: 'Edit',
          filePath: path.join(work, 'link', 'guard-rules.mjs'),
          agentType: 'backend',
          projectDir: dir,
        });
        assert.equal(decision(viaLink), 'ask');
        const viaChain = checkEdit({
          toolName: 'Write',
          filePath: path.join(work, 'chain', 'neu.mjs'),
          agentType: 'backend',
          projectDir: dir,
        });
        assert.equal(decision(viaChain), 'ask');
        const normal = checkEdit({
          toolName: 'Edit',
          filePath: path.join(work, 'src', 'a.ts'),
          agentType: 'backend',
          projectDir: dir,
        });
        assert.equal(decision(normal), 'allow');
      });
    });
  });
});
