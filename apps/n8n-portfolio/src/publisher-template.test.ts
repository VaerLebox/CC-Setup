import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Tests for the workflow template of the private `portfolio-publisher` repo (issue #79,
// threat model P1, P2, P8, N-E4, N-E6, N-T8). The template is read as text; the shell logic of
// the "Verify bundle" step (P3-P7) is tested in scripts/tests/scripts.test.sh.
const templatePath = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '.github',
  'showcase',
  'publish-portfolio.yml',
);
const template = fs.readFileSync(templatePath, 'utf8');
const lines = template.split('\n');

function jobBody(name: string): string[] {
  const start = lines.findIndex((line) => line === `  ${name}:`);
  expect(start).toBeGreaterThan(-1);
  const rest = lines.slice(start + 1);
  const length = rest.findIndex((line) => /^ {2}\S/.test(line));
  return length === -1 ? rest : rest.slice(0, length);
}

const withoutComments = (body: string[]): string[] =>
  body.filter((line) => !line.trim().startsWith('#'));

describe('portfolio-publisher workflow template', () => {
  it('has no permissions at the top and per-job permissions', () => {
    expect(template).toMatch(/^permissions: \{\}$/m);
    expect(jobBody('build').join('\n')).toContain('contents: read');
    expect(jobBody('assemble').join('\n')).toContain('contents: read');
    expect(jobBody('push').join('\n')).toContain('permissions: {}');
  });

  it('pins every action to a full commit SHA with a version comment', () => {
    const uses = lines.filter((line) => /^\s*(- )?uses:/.test(line));
    expect(uses.length).toBeGreaterThan(5);
    for (const line of uses) {
      expect(line).toMatch(/uses: [\w-]+\/[\w.-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/);
    }
  });

  it('never uses pull_request_target and has only a manual trigger', () => {
    expect(template).not.toContain('pull_request_target');
    expect(template).toMatch(/^on:\n {2}workflow_dispatch:/m);
  });

  it('passes inputs only via env or with, never inside run scripts (N-T8)', () => {
    let inRun = false;
    let runIndent = 0;
    for (const line of lines) {
      const indent = line.length - line.trimStart().length;
      if (inRun && line.trim() !== '' && indent <= runIndent) inRun = false;
      if (inRun) expect(line).not.toContain('${{');
      if (/^\s*(- )?run: [|>]/.test(line)) {
        inRun = true;
        runIndent = indent;
      } else if (/^\s*(- )?run: /.test(line)) {
        expect(line).not.toContain('${{');
      }
    }
  });

  it('references the secret exactly once, in the env of the push step (P2, N-E6)', () => {
    expect(template.match(/secrets\./g)).toHaveLength(1);
    const push = jobBody('push').join('\n');
    expect(push).toMatch(/DEPLOY_KEY: \$\{\{ secrets\.PORTFOLIO_DEPLOY_KEY \}\}/);
    expect(jobBody('build').join('\n')).not.toContain('secrets.');
    expect(jobBody('assemble').join('\n')).not.toContain('secrets.');
  });

  it('writes the key with umask 077, never prints it and cleans up always (P2)', () => {
    const push = withoutComments(jobBody('push')).join('\n');
    expect(push).toContain('umask 077');
    expect(push).toContain('$RUNNER_TEMP/deploy_key');
    expect(push).not.toMatch(/set -\w*x/);
    expect(push).not.toMatch(/echo[^\n]*DEPLOY_KEY/);
    expect(push).toMatch(/if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP\/deploy_key"/);
  });

  it('push job: no CC-Setup code, no node/npm/pnpm/npx, no cache, only download-artifact (P1)', () => {
    const body = withoutComments(jobBody('push'));
    const text = body.join('\n');
    const uses = body.filter((line) => /uses:/.test(line));
    expect(uses).toHaveLength(1);
    expect(uses[0]).toContain('actions/download-artifact@');
    expect(text).not.toMatch(/\b(node|npm|pnpm|npx|corepack|yarn)\b/);
    expect(text).not.toMatch(/cache/i);
    expect(text).not.toContain('checkout');
    expect(text).not.toContain('vars.SOURCE_REPO');
  });

  it('assemble job: no secret, no persisted credentials, anonymous clone (P1)', () => {
    const text = jobBody('assemble').join('\n');
    expect(text).toContain('persist-credentials: false');
    expect(text).toContain('git clone --quiet "https://github.com/$TARGET_REPO.git" showcase');
    expect(text).not.toContain('ssh');
  });

  it('pushes without force, with a pinned host key and strict checking (P8)', () => {
    const push = jobBody('push').join('\n');
    expect(push).toContain('StrictHostKeyChecking=yes');
    expect(push).toContain('UserKnownHostsFile=');
    expect(push).toContain('github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI');
    expect(push).toContain('refs/release/candidate:refs/heads/main');
    expect(push).not.toContain('--force');
    expect(push).not.toMatch(/ \+refs|:\+/);
    expect(push.match(/git -C verify\.git push/g)).toHaveLength(1);
  });

  it('keeps repo names out of the template text (variables instead)', () => {
    expect(template).toContain('vars.SOURCE_REPO');
    expect(template).toContain('vars.TARGET_REPO');
    expect(template).not.toMatch(/marc-schlueter|VaerLebox|CC-Setup\/|github\.io/);
    expect(template.toLowerCase()).not.toContain('pages');
  });

  it('runs the exact built commit through the build output (assemble needs build)', () => {
    expect(template).toContain('ref: ${{ needs.build.outputs.source_sha }}');
    expect(jobBody('push').join('\n')).toContain('needs: assemble');
  });

  // Issue #99: a clean checkout has no dist/ of @cc-setup/shared. Run the build job's own pnpm
  // commands (taken from the template) in a copy of the tracked files without any dist folder.
  it('passes the build job pnpm commands in a clean checkout (issue #99)', () => {
    const commands = withoutComments(jobBody('build'))
      .filter((line) => /^\s+run: pnpm /.test(line))
      .map((line) => line.replace(/^\s+run: /, ''));
    expect(commands[0]).toContain('pnpm install');
    const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-clean-'));
    try {
      const files = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot })
        .toString()
        .split('\0')
        .filter((file) => file !== '' && fs.existsSync(path.join(repoRoot, file)));
      for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
        fs.copyFileSync(path.join(repoRoot, file), path.join(tmp, file));
      }
      expect(fs.existsSync(path.join(tmp, 'packages', 'shared', 'dist'))).toBe(false);
      // On Windows the temp dir can be on another drive than the repo, where pnpm would pick an
      // empty default store and fail offline. Point the copy at the repo's store explicitly.
      const storeDir = execSync('pnpm store path', { cwd: repoRoot }).toString().trim();
      for (const command of commands) {
        const offline = command.startsWith('pnpm install')
          ? `${command} --offline --store-dir "${storeDir}"`
          : command;
        execSync(offline, { cwd: tmp, stdio: 'pipe' });
      }
      expect(fs.existsSync(path.join(tmp, 'apps', 'n8n-portfolio', 'dist', 'showcase'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 300_000);
});
