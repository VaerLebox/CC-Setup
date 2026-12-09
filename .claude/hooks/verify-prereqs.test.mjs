import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  checkPrerequisites,
  DEPS_MISSING_REASON,
  HOOK_TIMEOUT_MS,
  PNPM_MISSING_REASON,
  PNPM_TIMEOUT_REASON,
  PNPM_VERSION_TIMEOUT_MS,
  UNEXPECTED_ERROR_REASON,
  VERIFY_TIMEOUT_MS,
} from './verify-prereqs.mjs';

describe('checkPrerequisites', () => {
  it('blockiert mit konkretem Fix, wenn pnpm fehlt', () => {
    const reason = checkPrerequisites({ pnpmAvailable: false, nodeModulesExists: true });
    assert.equal(reason, PNPM_MISSING_REASON);
    assert.match(reason, /corepack enable pnpm/);
  });

  it('blockiert mit konkretem Fix, wenn node_modules fehlt', () => {
    const reason = checkPrerequisites({ pnpmAvailable: true, nodeModulesExists: false });
    assert.equal(reason, DEPS_MISSING_REASON);
    assert.match(reason, /pnpm install --frozen-lockfile/);
  });

  it('meldet pnpm zuerst, wenn beides fehlt', () => {
    const reason = checkPrerequisites({ pnpmAvailable: false, nodeModulesExists: false });
    assert.equal(reason, PNPM_MISSING_REASON);
  });

  it('lässt durch, wenn alles vorhanden ist', () => {
    assert.equal(checkPrerequisites({ pnpmAvailable: true, nodeModulesExists: true }), null);
  });
});

describe('Zeitbudget', () => {
  it('Summe der Teil-Timeouts liegt deutlich unter dem Hook-Timeout', () => {
    const total = PNPM_VERSION_TIMEOUT_MS + VERIFY_TIMEOUT_MS;
    assert.ok(total <= HOOK_TIMEOUT_MS - 30 * 1000, `Summe ${total} ms zu nah an Hook-Timeout`);
  });
});

describe('pnpm-Timeout', () => {
  it('meldet Zeitüberschreitung statt "nicht gefunden"', () => {
    const reason = checkPrerequisites({
      pnpmAvailable: false,
      pnpmTimedOut: true,
      nodeModulesExists: true,
    });
    assert.equal(reason, PNPM_TIMEOUT_REASON);
    assert.doesNotMatch(reason, /nicht gefunden/);
  });
});

describe('Stop-Hook (Integration)', () => {
  const hook = path.join(import.meta.dirname, 'verify-before-stop.mjs');
  const runHook = (input, cwd, env) =>
    spawnSync(process.execPath, [hook], { input, encoding: 'utf8', cwd, env, timeout: 60000 });

  it('blockiert bei ungültiger Eingabe (null) statt mit Exit 1 abzubrechen', () => {
    const result = runHook('null', process.cwd(), process.env);
    assert.equal(result.status, 0);
    const out = JSON.parse(result.stdout);
    assert.equal(out.decision, 'block');
    assert.equal(out.reason, UNEXPECTED_ERROR_REASON);
  });

  it('blockiert mit pnpm-Hinweis, wenn pnpm nicht im PATH ist', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'stop-hook-'));
    try {
      writeFileSync(path.join(dir, 'package.json'), '{}');
      const env = { ...process.env, PATH: dir, Path: dir };
      const result = runHook(JSON.stringify({ cwd: dir }), dir, env);
      assert.equal(result.status, 0);
      const out = JSON.parse(result.stdout);
      assert.equal(out.decision, 'block');
      assert.equal(out.reason, PNPM_MISSING_REASON);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
