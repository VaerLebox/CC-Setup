import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  checkAccess,
  checkDiscordSetup,
  checkPermissions,
  parseUserId,
} from './discord-access-check.mjs';

const ID = '123456789012345678';
const good = { dmPolicy: 'allowlist', allowFrom: [ID], groups: {}, pending: {} };
const posixOnly = { skip: process.platform === 'win32' ? 'POSIX-only' : false };

describe('checkAccess (AK-1)', () => {
  it('accepts exactly the expected setup', () => {
    assert.deepEqual(checkAccess(good, ID), []);
  });
  it('rejects every deviation', () => {
    const bad = [
      { ...good, dmPolicy: 'pairing' },
      { ...good, allowFrom: [] },
      { ...good, allowFrom: [ID, '999999999999999999'] },
      { ...good, allowFrom: ['999999999999999999'] },
      { ...good, groups: { 1: {} } },
      { ...good, pending: { abc: {} } },
      { ...good, mentionPatterns: ['x'] },
      { ...good, mentionPatterns: [] },
      { ...good, groups: undefined },
      null,
      [],
    ];
    for (const access of bad) assert.notDeepEqual(checkAccess(access, ID), []);
  });
});

describe('parseUserId', () => {
  it('reads DISCORD_USER_ID', () => {
    assert.equal(parseUserId(`# c\nDISCORD_USER_ID=${ID}\n`), ID);
    assert.equal(parseUserId(`DISCORD_USER_ID="${ID}"\r\n`), ID);
  });
  it('rejects missing or malformed ids', () => {
    assert.equal(parseUserId(''), null);
    assert.equal(parseUserId('DISCORD_USER_ID=abc'), null);
    assert.equal(parseUserId('DISCORD_USER_ID=123'), null);
  });
});

describe('checkDiscordSetup and checkPermissions (AK-9)', () => {
  let home;
  let dir;
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'discord-check-'));
    dir = path.join(home, '.claude', 'channels', 'discord');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    mkdirSync(path.join(home, '.config', 'cc-setup'), { recursive: true });
    writeFileSync(path.join(home, '.config', 'cc-setup', 'discord.env'), `DISCORD_USER_ID=${ID}\n`);
    writeFileSync(path.join(dir, 'access.json'), JSON.stringify(good));
    writeFileSync(path.join(dir, '.env'), 'DISCORD_BOT_TOKEN=x\n');
    if (process.platform !== 'win32') {
      chmodSync(dir, 0o700);
      chmodSync(path.join(dir, '.env'), 0o600);
    }
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('passes for a correct setup', () => {
    assert.deepEqual(checkDiscordSetup(home), []);
  });
  it('fails when discord.env is missing', () => {
    rmSync(path.join(home, '.config', 'cc-setup', 'discord.env'));
    assert.notDeepEqual(checkDiscordSetup(home), []);
  });
  it('fails when access.json is invalid JSON or wrong', () => {
    writeFileSync(path.join(dir, 'access.json'), '{');
    assert.notDeepEqual(checkDiscordSetup(home), []);
    writeFileSync(path.join(dir, 'access.json'), JSON.stringify({ ...good, dmPolicy: 'pairing' }));
    assert.notDeepEqual(checkDiscordSetup(home), []);
  });
  it('fails when the token file is missing', () => {
    rmSync(path.join(dir, '.env'));
    assert.notDeepEqual(checkDiscordSetup(home), []);
  });
  it('rejects a group-readable folder', posixOnly, () => {
    chmodSync(dir, 0o750);
    assert.notDeepEqual(checkPermissions(dir), []);
  });
  it('rejects a group-readable token file', posixOnly, () => {
    chmodSync(path.join(dir, '.env'), 0o640);
    assert.notDeepEqual(checkPermissions(dir), []);
  });
});
