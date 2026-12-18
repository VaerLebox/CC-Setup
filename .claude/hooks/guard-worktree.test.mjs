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

describe('#305 git config und die Datei .git im Worktree', () => {
  it('AK-1: verweigert schreibendes git config in jeder Variante', () => {
    for (const cmd of [
      'git config core.fsmonitor "touch x"',
      'git config --local core.pager x',
      'git config --worktree core.fsmonitor x',
      'git config --file .git/config core.sshCommand x',
      `git -C ${ROOT} config core.sshCommand x`,
      'git config set core.editor vim',
      'git config unset core.pager',
      'git config --unset core.pager',
      'git config --unset-all core.pager',
      'git config --add remote.origin.fetch x',
      'git config --replace-all core.pager x',
      'git config --edit',
      'git config -e',
      'git config --remove-section core',
      'git config --rename-section a b',
      'git config CORE.FSMONITOR x',
      'git config filter.x.clean cat',
      'git config diff.x.textconv cat',
      'git config core.worktree /x',
      'git config gpg.program x',
      'git config credential.helper "!x"',
      'git config user.name x',
      'git config --get core.pager --unset',
      'git status && git config core.pager x',
      'git status; git config core.pager x',
    ]) {
      assert.equal(decision(run(cmd)), 'deny', cmd);
      assert.equal(decision(run(cmd, { agentType: 'moderator' })), 'deny', cmd);
    }
  });

  it('AK-1: verweigert git -c mit Schlüsseln, die Programme starten', () => {
    for (const cmd of [
      'git -c core.fsmonitor=x status',
      'git -c core.pager=x log',
      'git -c core.sshCommand=x fetch',
      'git -c core.editor=x commit',
      'git -c core.worktree=/x status',
      'git -c filter.x.clean=x add .',
      'git -c diff.x.textconv=x diff',
      'git -c gpg.program=x commit -m y',
      'git -c credential.helper=x push origin feat/1-x',
      'git -c CORE.FSMONITOR=x status',
      'git -ccore.pager=x log',
      'git --config-env=core.fsmonitor=V status',
      'git --config-env core.fsmonitor=V status',
      'git -C /repo -c core.fsmonitor=x status',
      'git -c "core.sshCommand=ssh -i x" fetch',
    ]) {
      assert.equal(decision(run(cmd)), 'deny', cmd);
    }
  });

  it('AK-1: erlaubt Lesen der Konfiguration und harmlose Optionen', () => {
    for (const cmd of [
      'git config --get user.name',
      'git config --list',
      'git config -l',
      'git config --get-all remote.origin.url',
      'git config --get-regexp ^remote',
      'git config --show-origin --get user.name',
      'git config --local --get core.pager',
      'git config get user.name',
      'git config list',
      'git -c color.ui=always diff',
      'git -c user.name=x commit -m y',
    ]) {
      assert.equal(decision(run(cmd)), 'allow', cmd);
    }
  });

  it('AK-2: Edit und Write auf die Datei .git im Worktree sind verboten', () => {
    for (const toolName of ['Edit', 'Write', 'MultiEdit']) {
      for (const filePath of [`${WT}/.git`, `${ROOT}/.claude/worktrees/Y/.git`]) {
        const result = checkEdit({ toolName, filePath, agentType: 'backend', projectDir: ROOT });
        assert.equal(decision(result), 'deny', `${toolName} ${filePath}`);
      }
    }
    const config = checkEdit({
      toolName: 'Edit',
      filePath: `${WT}/.gitignore`,
      agentType: 'backend',
      projectDir: ROOT,
    });
    assert.equal(decision(config), 'allow');
  });

  it('AK-2: Shell-Schreiben auf die Datei .git ist verboten', () => {
    for (const cmd of [
      'echo gitdir: x > .git',
      'echo x >> ./.git',
      `echo x > ${WT}/.git`,
      'cp a .git',
      'mv a .git',
      'echo x | tee .git',
      'sed -i s/a/b/ .git',
      'ln -s a .git',
      'echo x > ../X/.git',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
    for (const cmd of ['echo x > .gitignore', 'echo x > foo.git', 'git add .gitignore']) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('AK-3: git push -u origin <branch> bleibt erlaubt', () => {
    assert.equal(decision(inWt('git push -u origin feat/305-x')), 'allow');
    assert.equal(decision(inWt('git push --set-upstream origin feat/305-x')), 'allow');
  });
});

describe('#306 Agenten starten kein claude', () => {
  it('AK-1: verweigert claude in jeder Aufrufform', () => {
    for (const cmd of [
      'claude -p "hi"',
      'claude',
      '/usr/local/bin/claude -p x',
      '~/.local/bin/claude -p x',
      './node_modules/.bin/claude -p x',
      'claude.exe -p x',
      '"claude" -p x',
      'c\\laude -p x',
      'pnpm exec claude -p x',
      'pnpm --filter x exec claude -p x',
      'pnpm dlx @anthropic-ai/claude-code -p x',
      'npx claude -p x',
      'npx -y @anthropic-ai/claude-code -p x',
      'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js -p x',
      'node ./bin/claude.js -p x',
      'echo hi && claude -p x',
      'git status; claude -p x',
      'echo hi | claude -p x',
      '(claude -p x)',
      '{ claude -p x; }',
      'echo $(claude -p x)',
      'echo `claude -p x`',
      'timeout 5 claude -p x',
      'nohup claude -p x',
      'env FOO=1 claude -p x',
      'FOO=1 claude -p x',
      'nice -n 5 claude -p x',
      'if true; then claude -p x; fi',
      'echo x | xargs claude -p',
      'bash -c "claude -p x"',
      "sh -c 'pnpm exec claude -p x'",
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
      assert.equal(decision(inWt(cmd, { agentType: 'moderator' })), 'deny', cmd);
    }
  });

  it('erlaubt Befehle, die nur das Wort claude oder den Ordner .claude nennen', () => {
    for (const cmd of [
      'which claude',
      'command -v claude',
      'echo claude',
      'git commit -m "docs: claude hooks"',
      'grep claude CLAUDE.md',
      'cat CLAUDE.md',
      'ls .claude',
      'gh issue create --title "claude im Worktree" --body x',
      'pnpm test',
      'pnpm exec vitest run',
      'node scripts/brain.mjs write',
      'node --test .claude/hooks/guard-rules.test.mjs',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });
});
