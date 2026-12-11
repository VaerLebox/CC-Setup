// Assemble one showcase release as a git bundle (issue #79, threats N-T7, N-R1, N-I12, N-I14).
//
// Runs inside the private `portfolio-publisher` repo's `assemble` job WITHOUT any secret, started
// as plain `node assemble-release.mjs ...` (no pnpm/npm). Therefore: a single file, only `node:`
// imports (a test enforces this), and the build artifact is treated as data only.
// The script never pushes and never tags; the `push` job re-checks the bundle and does both.
//
// Usage: node assemble-release.mjs --artifact <dir> --repo <clone-dir> --version <X.Y.Z> --bundle <file>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const BOT_NAME = 'github-actions[bot]';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

// The showcase file set (ADR 0005 section 1, ADR 0006 section 5: sub-workflow files). Same pattern
// as P6 in the `push` job; a test keeps this, the template and src/showcase.ts in sync (U8).
export const SHOWCASE_PATH =
  /^(README\.md|LICENSE|CHANGELOG\.md|workflows\/[a-z0-9-]+\/(workflow\.json|README\.md|screenshot\.png|sub-[a-z0-9-]+\.json|screenshot-sub-[a-z0-9-]+\.png))$/;

// Mirror of ALLOWED_PNG_CHUNKS (src/png.ts, ADR 0005 section 3). This script runs standalone
// (no imports from the workshop), so the list is duplicated; a test keeps both in sync.
export const ALLOWED_PNG_CHUNKS = [
  'IHDR',
  'PLTE',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'pHYs',
  'IDAT',
  'IEND',
];
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

export class ReleaseError extends Error {}

function fail(message) {
  throw new ReleaseError(message);
}

/** Strict chunk walk: only allowed chunk types, valid checksums, IEND last, nothing after it. */
export function checkPng(bytes, rel) {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    fail(`not a PNG file: ${rel}`);
  }
  let offset = 8;
  let sawEnd = false;
  let first = true;
  while (offset < bytes.length) {
    if (sawEnd) fail(`PNG has data after IEND: ${rel}`);
    if (offset + 12 > bytes.length) fail(`PNG is truncated: ${rel}`);
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) fail(`PNG is truncated: ${rel}`);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!ALLOWED_PNG_CHUNKS.includes(type)) fail(`PNG chunk not allowed (${type}): ${rel}`);
    if (first && type !== 'IHDR') fail(`PNG does not start with IHDR: ${rel}`);
    first = false;
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) {
      fail(`PNG has a bad checksum: ${rel}`);
    }
    sawEnd = type === 'IEND';
    offset = end;
  }
  if (!sawEnd) fail(`PNG has no IEND: ${rel}`);
}

/** Walks the artifact; returns the relative file paths or throws on the first violation. */
export function collectArtifactFiles(artifactDir) {
  const files = [];
  let total = 0;
  const walk = (relative) => {
    for (const entry of fs.readdirSync(path.join(artifactDir, relative))) {
      const rel = path.posix.join(relative.split(path.sep).join('/'), entry);
      const segments = rel.split('/');
      if (segments.includes('..') || segments.some((s) => !SAFE_SEGMENT.test(s))) {
        fail(`artifact path not allowed: ${rel}`);
      }
      if (segments.some((s) => s.startsWith('.'))) {
        fail(`artifact must not contain dot-prefixed paths (.git, .github): ${rel}`);
      }
      const stat = fs.lstatSync(path.join(artifactDir, rel));
      if (stat.isSymbolicLink()) fail(`artifact contains a symlink: ${rel}`);
      if (stat.isDirectory()) {
        walk(rel);
        continue;
      }
      if (!stat.isFile()) fail(`artifact contains a non-regular file: ${rel}`);
      if (!SHOWCASE_PATH.test(rel)) fail(`artifact file not in the showcase file set: ${rel}`);
      total += stat.size;
      if (total > MAX_TOTAL_BYTES) fail('artifact is larger than 20 MB');
      if (rel.endsWith('.png')) checkPng(fs.readFileSync(path.join(artifactDir, rel)), rel);
      files.push(rel);
    }
  };
  walk('');
  if (!files.includes('README.md')) fail('artifact has no README.md');
  return files;
}

function git(repoDir, args) {
  return execFileSync(
    'git',
    ['-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false', '-c', 'core.fileMode=false', ...args],
    { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function clearWorkingTree(repoDir) {
  for (const entry of fs.readdirSync(repoDir)) {
    if (entry !== '.git') {
      fs.rmSync(path.join(repoDir, entry), { recursive: true, force: true });
    }
  }
}

/**
 * Replaces the content of the (anonymous) clone with the artifact, creates exactly one commit
 * `release: v<version>` as the bot and writes a git bundle with the branch `release-candidate`.
 */
export function assembleRelease({ artifactDir, repoDir, version, bundlePath }) {
  if (!SEMVER.test(version)) fail(`version is not X.Y.Z: ${version}`);
  const tag = `v${version}`;
  const files = collectArtifactFiles(artifactDir);

  if (git(repoDir, ['tag', '--list', tag]).trim() !== '') fail(`tag ${tag} already exists`);

  clearWorkingTree(repoDir);
  for (const rel of files) {
    const target = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, fs.readFileSync(path.join(artifactDir, rel)));
  }

  const identity = ['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`];
  git(repoDir, ['add', '--all']);
  git(repoDir, [...identity, 'commit', '--no-verify', '-m', `release: ${tag}`]);
  git(repoDir, ['update-ref', 'refs/heads/release-candidate', 'HEAD']);
  fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
  git(repoDir, ['bundle', 'create', bundlePath, 'refs/heads/release-candidate']);
}

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!key?.startsWith('--') || argv[i + 1] === undefined) fail(`bad arguments near: ${key}`);
    values[key.slice(2)] = argv[i + 1];
  }
  for (const name of ['artifact', 'repo', 'version', 'bundle']) {
    if (!values[name]) fail(`missing --${name}`);
  }
  return {
    artifactDir: path.resolve(values.artifact),
    repoDir: path.resolve(values.repo),
    version: values.version,
    bundlePath: path.resolve(values.bundle),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assembleRelease(parseArgs(process.argv.slice(2)));
    process.stdout.write('release commit assembled and bundled\n');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unexpected error';
    process.stderr.write(`assemble aborted: ${message}\n`);
    process.exitCode = 1;
  }
}
