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
    const ignored = checkEdit({
      toolName: 'Edit',
      filePath: `${WT}/.gitignore`,
      agentType: 'backend',
      projectDir: ROOT,
    });
    assert.equal(decision(ignored), 'allow');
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

describe('#289 find, checkout/restore und weitere Lücken aus den Reviews', () => {
  it('AK-1: sperrt find mit schreibenden oder ausführenden Aktionen (je Option)', () => {
    for (const cmd of [
      'find . -fprint CLAUDE.md',
      'find . -fprint0 out.txt',
      'find . -fprintf out.txt "%p"',
      'find . -fls out.txt',
      'find .claude -delete',
      'find . -name x -delete',
      'find . -exec cp {} CLAUDE.md \\;',
      'find . -execdir rm {} \\;',
      'find . -ok rm {} \\;',
      'find . -okdir rm {} \\;',
      "find . '-exec' true ';'",
      'timeout 5 find . -delete',
      'echo . | xargs find -delete',
      'echo $(find . -delete)',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('AK-3: normale find-Suchen bleiben erlaubt', () => {
    for (const cmd of [
      'find . -name "*.ts"',
      'find apps -type f -name "*.mjs" -newer package.json',
      'find . -maxdepth 2 -type d -print',
      'find . -name x | wc -l',
      'git commit -m "docs: find -exec erklärt"',
      'echo find -delete',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('AK-2: sperrt git checkout und restore --source auf geschützte Dateien', () => {
    for (const cmd of [
      'git checkout -- CLAUDE.md',
      'git checkout main -- .claude/hooks/guard-rules.mjs',
      'git checkout HEAD~1 -- .github/workflows/ci.yml',
      'git checkout main CLAUDE.md',
      'git checkout origin/main -- SECURITY.md LICENSE',
      'git checkout -- .claude',
      'git restore --source=main CLAUDE.md',
      'git restore --source main -- .claude/settings.json',
      'git restore -s main .github/',
      'git restore --source=HEAD~1 --staged --worktree CLAUDE.md',
      'git -C . checkout main -- CLAUDE.md',
      'git checkout main -- ../../hooks/guard-rules.mjs',
      'cd ../../.. && git checkout main -- CLAUDE.md',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('AK-2: normale checkout- und restore-Aufrufe bleiben erlaubt', () => {
    for (const cmd of [
      'git checkout -b feat/289-x',
      'git checkout feat/289-x',
      'git checkout main -- apps/web/src/a.ts',
      'git checkout -- src/a.ts',
      'git restore src/a.ts',
      'git restore --staged src/a.ts',
      'git restore --source=main src/a.ts',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('S10: cp, mv, install und ln in Klammern, Blöcken, if und hinter Wrappern', () => {
    for (const cmd of [
      '(cp a ../../hooks/x)',
      '(cp a CLAUDE.md)',
      '{ cp a CLAUDE.md; }',
      '! cp a CLAUDE.md',
      'if true; then cp a CLAUDE.md; fi',
      'while false; do mv a CLAUDE.md; done',
      'timeout 5 cp a CLAUDE.md',
      'nice -n5 mv a SECURITY.md',
      'nice -n 5 install a LICENSE',
      'env X=1 ln -s a CLAUDE.md',
      '(ln -s a ../../hooks/link)',
      'echo $(cp a CLAUDE.md)',
      'echo `mv a CLAUDE.md`',
      '(sed -i s/a/b/ CLAUDE.md)',
      'time cp a CLAUDE.md',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
    for (const cmd of ['(cp a b)', '{ mv a b; }', 'timeout 5 cp a b', 'if true; then cp a b; fi']) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('S3-Rest: cd mit Platzhalter in Klammern oder Block macht Schreiben unprüfbar', () => {
    for (const cmd of [
      '(cd .c* && echo x > settings.json)',
      '{ cd .cl*; echo x > settings.json; }',
      '(cd $D && echo x > settings.json)',
      '(cd .claude && echo x > settings.json)',
      'if cd .git; then echo x > config; fi',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('Fehlalarm: cd mit reinem Platzhalter (src/*) erlaubt weiter Schreiben', () => {
    for (const cmd of [
      'cd src/* && echo x > a.txt',
      'cd * && echo x > a.txt',
      'cd apps/?? && echo x > a.txt',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
    assert.equal(decision(inWt('cd .* && echo x > a.txt')), 'deny');
  });

  it('S11: /proc/self/env*, jq include/import, gojq/yq mit env und tar auf Platzhalter', () => {
    for (const cmd of [
      'cat /proc/self/env*',
      'cat /proc/self/environ*',
      'head -c 100 /proc/self/e?viron',
      'jq -n \'include "x"; .\'',
      'jq -n \'import "a" as a; .\'',
      'jq -n \'include "x" {search: "."}; .\'',
      'gojq -n env',
      "yq -n 'env(HOME)'",
      "yq -n 'strenv(HOME)'",
      "jaq -n 'env'",
      'tar cf - .e*',
      'tar cf x.tar .env',
      'zip x.zip .env',
      'rsync .env /tmp/x',
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
    for (const cmd of ['tar cf x.tar apps', 'jq .name package.json', 'yq .name package.yaml']) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
  });

  it('R11: > mit $VAR und $( im selben Text in Anführungszeichen ist keine Umleitung', () => {
    for (const cmd of [
      'echo "a > $VAR und $(date)"',
      'echo "x > $HOME/f `date`"',
      'git commit -m "feat: a > $B und $(x)"',
      "echo 'a > $B $(x)'",
      'echo hi # a > $VAR und $(x)',
      'echo hi # a > b `x`',
      'echo "$(date)" "a > b"',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
    for (const cmd of [
      'echo "$(echo x > CLAUDE.md)"',
      'echo "a" "$(echo x > CLAUDE.md)"',
      'echo "`echo x > CLAUDE.md`"',
      'echo "$(echo "a" > CLAUDE.md)"',
      'echo "$(echo "x" "$(echo y > CLAUDE.md)")"',
      'echo hi # c\necho x > CLAUDE.md',
      'echo \\# > CLAUDE.md',
      'echo "a; b" > CLAUDE.md',
      "echo 'a && b' > CLAUDE.md",
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('R12: jq-Prüfung gilt je Teilbefehl, nicht für die ganze Zeile', () => {
    for (const cmd of [
      'jq . a.json && echo env',
      'jq .name package.json | grep env',
      'jq -r .a x.json; env | wc -l',
    ]) {
      assert.equal(decision(inWt(cmd)), 'allow', cmd);
    }
    for (const cmd of [
      "jq -n '. | env'",
      "jq -n 'x' && jq -n 'env'",
      'echo "$(jq -n env)"',
      'jq -n "a\\" ; env"',
      "jq -n 'env",
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });
});

describe('Laufzeit der neuen Prüfungen', () => {
  it('wertet lange Befehle mit den neuen Mustern in linearer Zeit aus', () => {
    const units = [
      'find ',
      'cd .. ',
      'echo a > b ',
      'jq ',
      '"a ',
      '`',
      '# ',
      'sed -i ',
      "<<'X'\n",
      'timeout 5 ',
      'ln -s a ',
    ];
    for (const unit of units) {
      const cmd = unit.repeat(Math.floor((64 * 1024) / unit.length));
      const start = performance.now();
      inWt(cmd);
      inWt(cmd, { agentType: 'moderator' });
      assert.ok(performance.now() - start < 3000, JSON.stringify(unit));
    }
  });
});

describe('#309 Heredoc-Text bei gh issue/pr ist keine Shell', () => {
  const TEXT = 'Siehe .claude/worktrees/<name>/CLAUDE.md und <name>.key sowie <name>.env';
  const gh = (head, body, delimiter = "'EOF'", tail = ')"') =>
    `${head} "$(cat <<${delimiter}\n${body}\nEOF\n${tail}`;

  it('AK-1: Text im Heredoc mit Begrenzer in Anführungszeichen wird nicht geprüft', () => {
    for (const head of [
      'gh issue create --title t --body',
      'gh issue comment 5 --body',
      'gh issue edit 5 --body',
      'gh pr create --draft --title t --body',
      'gh pr comment 5 --body',
      'gh pr edit 5 --body',
      'FOO=1 gh pr create --title t --body',
    ]) {
      for (const delimiter of ["'EOF'", '"EOF"', '\\EOF']) {
        assert.equal(decision(inWt(gh(head, TEXT, delimiter))), 'allow', `${head} ${delimiter}`);
      }
    }
    const withDash =
      'gh pr create --title t --body "$(cat <<-\'EOF\'\n\t.key > <name>.key\n\tEOF\n)"';
    assert.equal(decision(inWt(withDash)), 'allow');
    const bodyFile = `gh issue create --title t --body-file - <<'EOF'\n${TEXT}\nEOF`;
    assert.equal(decision(inWt(bodyFile)), 'allow');
  });

  it('AK-1: Umleitungen außerhalb des Heredoc bleiben gesperrt', () => {
    const head = 'gh issue create --title t --body';
    for (const cmd of [
      `${gh(head, TEXT, "'EOF'", ')" > CLAUDE.md')}`,
      `${gh(head, TEXT)}\necho x > CLAUDE.md`,
      `${gh(head, TEXT)}\ncat .env`,
      `echo x > ../../hooks/x\n${gh(head, TEXT)}`,
      `${gh(head, TEXT)} && echo x > .claude/settings.json`,
      `gh issue create --title t --body "$(cat > CLAUDE.md <<'EOF'\n${TEXT}\nEOF\n)"`,
      `gh issue create --title t --body "$(cat >> ${ROOT}/CLAUDE.md <<'EOF'\n${TEXT}\nEOF\n)"`,
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('Randfälle: mehrere Heredocs und cat > datei', () => {
    const head = 'gh issue create --title t --body';
    const two = `${gh(head, TEXT)}\n${gh('gh pr comment 5 --body', TEXT)}`;
    assert.equal(decision(inWt(two)), 'allow');
    const twoThenRedirect = `${two}\necho x > CLAUDE.md`;
    assert.equal(decision(inWt(twoThenRedirect)), 'deny');
    const catFile = `gh issue create --title t --body "$(cat > notes.txt <<'EOF'\n${TEXT}\nEOF\n)"`;
    assert.equal(decision(inWt(catFile)), 'allow');
  });

  it('Der Heredoc wird nur bei gh issue/pr create|comment|edit mit cat gekürzt', () => {
    for (const cmd of [
      `cat <<'EOF' > CLAUDE.md\n${TEXT}\nEOF`,
      `cat > CLAUDE.md <<'EOF'\n${TEXT}\nEOF`,
      `bash <<'EOF'\necho x > CLAUDE.md\nEOF`,
      `gh issue create --title t && bash <<'EOF'\necho x > CLAUDE.md\nEOF`,
      `gh issue create --title t; bash <<'EOF'\necho x > CLAUDE.md\nEOF`,
      `gh issue create --title t --body "$(bash <<'EOF'\necho x > CLAUDE.md\nEOF\n)"`,
      `gh pr merge 5 --auto --squash <<'EOF'\necho x > CLAUDE.md\nEOF`,
      `gh issue create --title t --body "$(cat <<'A' <<'B'\necho x > CLAUDE.md\nA\nB\n)"`,
    ]) {
      assert.equal(decision(inWt(cmd)), 'deny', cmd);
    }
  });

  it('R3: ohne Anführungszeichen am Begrenzer wird Befehlsersetzung im Text weiter geprüft', () => {
    const head = 'gh issue create --title t --body';
    for (const body of [
      'Text $(echo x > CLAUDE.md) Ende',
      'Text `echo x > CLAUDE.md` Ende',
      'Text $(cp a ../../hooks/x) Ende',
      'Text $(cat .env) Ende',
      'Text $(claude -p x) Ende',
    ]) {
      assert.equal(decision(inWt(gh(head, body, 'EOF'))), 'deny', `ungequotet: ${body}`);
      assert.equal(decision(inWt(gh(head, body, "'EOF'"))), 'allow', `gequotet: ${body}`);
    }
    assert.equal(decision(inWt(gh(head, 'Nur Text ohne Sonderzeichen', 'EOF'))), 'allow');
  });
});
