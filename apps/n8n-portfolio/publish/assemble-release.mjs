// Assemble and commit one showcase release (issue #32, threat N-T7).
//
// Runs inside the showcase repo's `publish` job WITH a write token, started as plain
// `node assemble-release.mjs ...` (no pnpm/npm). Therefore: a single file, only `node:` imports
// (a test enforces this), and the build artifact is treated as data only.
//
// Usage: node assemble-release.mjs --artifact <dir> --repo <dir> --version <X.Y.Z> --source-sha <sha>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.html', '.css', '.svg', '.json', '.md']);
const ALLOWED_BARE_NAMES = new Set(['LICENSE', '.nojekyll']);
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA = /^[0-9a-f]{40}$/;
const PROTECTED_TOP_LEVEL = new Set(['.git', '.github']);

export class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message);
}

function isAllowedName(name) {
  return ALLOWED_BARE_NAMES.has(name) || ALLOWED_EXTENSIONS.has(path.extname(name));
}

/** Walks the artifact; returns the relative file paths or throws on the first violation. */
export function collectArtifactFiles(artifactDir) {
  const files = [];
  let total = 0;
  const walk = (relative) => {
    const absolute = path.join(artifactDir, relative);
    for (const entry of fs.readdirSync(absolute)) {
      const rel = path.posix.join(relative.split(path.sep).join('/'), entry);
      const segments = rel.split('/');
      if (segments.includes('..') || segments.some((s) => !SAFE_SEGMENT.test(s))) {
        fail(`artifact path not allowed: ${rel}`);
      }
      if (segments.some((s) => PROTECTED_TOP_LEVEL.has(s.toLowerCase()))) {
        fail(`artifact must not contain .git or .github: ${rel}`);
      }
      const stat = fs.lstatSync(path.join(artifactDir, rel));
      if (stat.isSymbolicLink()) fail(`artifact contains a symlink: ${rel}`);
      if (stat.isDirectory()) {
        walk(rel);
        continue;
      }
      if (!stat.isFile()) fail(`artifact contains a non-regular file: ${rel}`);
      if (!isAllowedName(entry)) fail(`artifact file type not allowed: ${rel}`);
      total += stat.size;
      if (total > MAX_TOTAL_BYTES) fail('artifact is larger than 20 MB');
      if (/\.(html|svg)$/.test(entry)) {
        if (/<script/i.test(fs.readFileSync(path.join(artifactDir, rel), 'utf8'))) {
          fail(`artifact contains a script element: ${rel}`);
        }
      }
      files.push(rel);
    }
  };
  walk('');
  if (!files.includes('index.html')) fail('artifact has no index.html');
  return files;
}

function git(repoDir, args) {
  return execFileSync('git', ['-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false', ...args], {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function clearWorkingTree(repoDir) {
  for (const entry of fs.readdirSync(repoDir)) {
    if (!PROTECTED_TOP_LEVEL.has(entry)) {
      fs.rmSync(path.join(repoDir, entry), { recursive: true, force: true });
    }
  }
}

/**
 * Replaces the repo content (except .git/ and .github/) with the artifact, creates exactly one
 * commit `release: v<version>`, tags `v<version>` and pushes branch and tag without force.
 */
export function assembleRelease({ artifactDir, repoDir, version, sourceSha }) {
  if (!SEMVER.test(version)) fail(`version is not X.Y.Z: ${version}`);
  if (!SHA.test(sourceSha)) fail('source SHA must be 40 lowercase hex characters');
  const tag = `v${version}`;
  const files = collectArtifactFiles(artifactDir);

  if (git(repoDir, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).trim() !== '') {
    fail(`tag ${tag} already exists on the remote`);
  }
  if (git(repoDir, ['tag', '--list', tag]).trim() !== '') fail(`tag ${tag} already exists`);

  clearWorkingTree(repoDir);
  for (const rel of files) {
    const target = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(artifactDir, rel), target);
  }

  const identity = [
    '-c',
    'user.name=github-actions[bot]',
    '-c',
    'user.email=41898282+github-actions[bot]@users.noreply.github.com',
  ];
  git(repoDir, ['add', '--all']);
  git(repoDir, [
    ...identity,
    'commit',
    '--allow-empty',
    '--no-verify',
    '-m',
    `release: ${tag}`,
    '-m',
    `Source: CC-Setup commit ${sourceSha}`,
  ]);
  git(repoDir, [...identity, 'tag', '-a', tag, '-m', `release: ${tag}`]);
  git(repoDir, ['push', '--atomic', 'origin', 'HEAD:refs/heads/main', `refs/tags/${tag}`]);
}

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!key?.startsWith('--') || argv[i + 1] === undefined) fail(`bad arguments near: ${key}`);
    values[key.slice(2)] = argv[i + 1];
  }
  for (const name of ['artifact', 'repo', 'version', 'source-sha']) {
    if (!values[name]) fail(`missing --${name}`);
  }
  return {
    artifactDir: path.resolve(values.artifact),
    repoDir: path.resolve(values.repo),
    version: values.version,
    sourceSha: values['source-sha'],
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assembleRelease(parseArgs(process.argv.slice(2)));
    process.stdout.write('release committed and pushed\n');
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : 'unexpected error';
    process.stderr.write(`publish aborted: ${message}\n`);
    process.exitCode = 1;
  }
}
