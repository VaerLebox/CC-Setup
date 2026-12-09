import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkPrerequisites, DEPS_MISSING_REASON, PNPM_MISSING_REASON } from './verify-prereqs.mjs';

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
