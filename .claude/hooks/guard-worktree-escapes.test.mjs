// Tests für die Review-Runde 1 von PR #310 (S1 bis S8): weitere Wege, aus dem Worktree auszubrechen.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBash } from './guard-rules.mjs';

const ROOT = '/home/marc/CC-Setup';
const WT = `${ROOT}/.claude/worktrees/X`;

const run = (command, opts = {}) =>
  checkBash({
    command,
    agentType: opts.agentType ?? 'backend',
    currentBranch: opts.branch ?? 'feat/1-x',
    cwd: opts.cwd ?? WT,
  });
const decision = (r) => r?.decision ?? 'allow';
const denies = (cmds, opts) => {
  for (const cmd of cmds) assert.equal(decision(run(cmd, opts)), 'deny', cmd);
};
const allows = (cmds, opts) => {
  for (const cmd of cmds) assert.equal(decision(run(cmd, opts)), 'allow', cmd);
};

describe('S1: falsche Heredoc-Marker', () => {
  it('Marker in Anführungszeichen oder Kommentar befreit nichts', () => {
    denies([
      `gh issue comment 1 --body "<<'X'" ; echo a > CLAUDE.md`,
      `gh issue comment 1 --body '<<"X"' ; echo a > CLAUDE.md\nX`,
      `gh issue comment 1 --body "foo cat <<'X'\n"\necho x > .claude/hooks/guard.mjs\nX`,
      `gh issue comment 1 -b x # cat <<'X'\necho x > CLAUDE.md\nX`,
      `gh issue comment 1 -b x \\\ncat <<'X'\necho x > CLAUDE.md\nX`,
      `gh issue create --body "$(cat <<'X'\ntext\nX\n)" && echo x > CLAUDE.md`,
      `gh issue create --body "$(cat <<'X'\ntext\nX\n)"\necho x > CLAUDE.md`,
    ]);
  });

  it('echter Heredoc mit Apostroph im Text bleibt erlaubt', () => {
    allows([
      `gh issue create --title t --body "$(cat <<'X'\nit's <name>.key in .claude/worktrees/<name>/CLAUDE.md\nX\n)"`,
    ]);
  });
});

describe('S2: claude-Start über Umwege', () => {
  it('verweigert pnpm, Wrapper, eval, script, watch, xargs und sh -c', () => {
    denies([
      'pnpm claude -p hi',
      'pnpm exec claude -p hi',
      'timeout -s KILL 5 claude -p hi',
      'stdbuf -o L claude -p hi',
      'env -u X claude -p hi',
      'env -C . claude -p hi',
      'exec -a x claude -p hi',
      'eval claude -p hi',
      'script -qc claude /dev/null',
      'watch claude',
      'echo a | xargs -n1 claude',
      'nohup claude -p hi',
      'setsid claude -p hi',
      'sh -c "claude -p hi"',
      "bash -c 'claude -p hi'",
      'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js',
    ]);
  });

  it('erlaubt das Installieren des Pakets und normale Wrapper', () => {
    allows([
      'pnpm add -g @anthropic-ai/claude-code',
      'timeout -s KILL 5 node x.mjs',
      'env -u X ls',
    ]);
  });
});

describe('S3: .git-Datei und .git/worktrees', () => {
  it('verweigert rm, mv, ln und Umleitung auf die .git-Datei', () => {
    denies([
      'rm .git',
      'rm -f .git',
      'mv .git b',
      'ln -sf x .git',
      'echo gitdir: /tmp/x > .git',
      'cp a .git',
    ]);
  });

  it('verweigert Schreiben in .git/worktrees/*/ und .git/info', () => {
    denies([
      `echo /tmp/x > ${ROOT}/.git/worktrees/X/commondir`,
      `echo x > ${ROOT}/.git/worktrees/X/gitdir`,
      `echo x > ${ROOT}/.git/worktrees/X/HEAD`,
      `echo x > ${ROOT}/.git/worktrees/X/config.worktree`,
      'echo x > ../../../.git/info/attributes',
    ]);
  });
});

describe('S4: weitere Schreibprogramme mit ..', () => {
  it('verweigert rsync, dd, tar, unzip, patch, perl, sed, touch, rm, truncate, cp -s, install, ln', () => {
    denies([
      'rsync a ../../hooks/x',
      'dd if=a of=../../hooks/x',
      'tar -xf a.tar -C ../../hooks',
      'tar -xf a.tar --directory=../../hooks',
      'unzip a.zip -d ../../hooks',
      'unzip a.zip -d ../../..',
      'patch ../../hooks/guard.mjs a.diff',
      'perl -pi -e s/a/b/ ../../hooks/guard.mjs',
      'sed -i s/a/b/ ../../hooks/guard.mjs',
      'touch ../../hooks/x',
      'rm ../../hooks/guard.mjs',
      'mv ../../hooks/guard.mjs x',
      'truncate -s0 ../../hooks/guard.mjs',
      'cp -s ../../hooks L',
      'install a ../../hooks/x',
      'ln -s ../.. L',
      'cd ../.. && touch hooks/x',
    ]);
  });

  it('erlaubt dieselben Programme im eigenen Worktree', () => {
    allows([
      'rsync a dist/x',
      'dd if=a of=out.bin',
      'tar -xf a.tar -C /tmp/x',
      'unzip a.zip -d tmp',
      'touch src/a.ts',
      'rm -f dist/a.js',
      'rm dist/*.js',
      'mv a.ts b.ts',
      'perl -pi -e s/a/b/ src/a.ts',
    ]);
  });
});

describe('S5: git checkout/restore mit Pathspec und Haupt-Checkout', () => {
  it('verweigert Globs, kombinierte Optionen und git -C', () => {
    denies([
      "git checkout main -- '.cl*'",
      "git checkout main -- ':(glob).claude/**'",
      "git checkout main -- '*'",
      'git restore -Ws main .claude/hooks/guard.mjs',
      'git restore -s main -- .claude',
      `git -C ${ROOT}/.claude checkout main -- hooks`,
      `git -C ${ROOT} checkout main -- .`,
      `git -C ${ROOT} reset --hard origin/x`,
      `cd ${ROOT} && git checkout main -- .`,
      `git --work-tree=${ROOT} checkout main -- .`,
    ]);
  });

  it('verweigert Ganzbaum-Schreiber gegen den Haupt-Checkout', () => {
    denies(
      [
        'git reset --hard origin/x',
        'git checkout -f main',
        'git merge origin/x',
        'git stash pop',
        'git stash apply',
        'git read-tree -u -m main',
        'git checkout-index -f -a',
        'git apply x.patch',
      ],
      { cwd: ROOT },
    );
    denies(['cd ../.. && git reset --hard origin/x', 'cd ../../.. && git merge origin/x']);
  });

  it('erlaubt dieselben Befehle im eigenen Worktree', () => {
    allows([
      'git reset --hard origin/x',
      'git merge origin/main',
      'git stash',
      'git stash pop',
      'git checkout feat/2-y',
      'git checkout main -- src/a.ts',
      "git checkout main -- 'src/*.ts'",
      'git restore src/a.ts',
    ]);
  });
});

describe('S6: Plumbing, das geschützte Dateien schreibt oder main bewegt', () => {
  it('verweigert update-index, checkout-index, read-tree -u, update-ref main, branch -f main, hash-object -w', () => {
    denies([
      'git update-index --cacheinfo 100644,abc,.claude/hooks/guard.mjs',
      'git update-index --assume-unchanged x',
      `git -C ${ROOT} update-index --cacheinfo 100644,abc,.claude/hooks/guard.mjs`,
      'git checkout-index -a',
      'git checkout-index -f .claude/x',
      'git read-tree -u -m main',
      'git update-ref refs/heads/main abc',
      'git update-ref -d refs/heads/main',
      'git branch -f main origin/evil',
      'git branch --force master abc',
      'git hash-object -w ../../hooks/x',
      'git hash-object -w .claude/hooks/x',
    ]);
  });

  it('erlaubt harmloses Plumbing', () => {
    allows([
      'git update-index --refresh',
      'git read-tree HEAD',
      'git update-ref refs/heads/feat/x abc',
      'git branch -f feat/x abc',
      'git hash-object src/a.ts',
      'git hash-object -w src/a.ts',
    ]);
  });
});

describe('S7: weitere gefährliche git -c Schlüssel', () => {
  it('verweigert Schlüssel, die Programme starten', () => {
    denies([
      'git -c remote.origin.uploadpack=x fetch origin',
      'git -c remote.origin.receivepack=x push origin HEAD',
      'git -c protocol.ext.allow=always fetch ext::sh',
      'git -c core.alternateRefsCommand=x status',
      'git -c trailer.x.command=x interpret-trailers f',
      'git -c submodule.x.update=!sh submodule update',
    ]);
  });
});

describe('S8: fd -x/-X wie find -exec', () => {
  it('verweigert fd mit Ausführung, erlaubt fd ohne', () => {
    denies([
      'fd -x rm',
      'fd -X rm',
      'fd . --exec rm',
      'fd -HIx rm',
      'fdfind -x rm',
      'echo a | xargs fd -x rm',
    ]);
    allows(['fd -e ts', 'fd foo src']);
  });
});
