import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  checkAccess,
  checkDiscordSetup,
  checkPermissions,
  parseDmChannelId,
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
  it('rejects the all-zero template value', () => {
    assert.equal(parseUserId('DISCORD_USER_ID=000000000000000000'), null);
  });
});

describe('parseDmChannelId', () => {
  it('reads the optional DISCORD_DM_CHANNEL_ID', () => {
    assert.equal(parseDmChannelId(`DISCORD_USER_ID=${ID}\nDISCORD_DM_CHANNEL_ID=${ID}\n`), ID);
    assert.equal(parseDmChannelId(`DISCORD_USER_ID=${ID}\n`), undefined);
  });
  it('returns null for malformed or template values', () => {
    assert.equal(parseDmChannelId('DISCORD_DM_CHANNEL_ID=abc'), null);
    assert.equal(parseDmChannelId('DISCORD_DM_CHANNEL_ID=000000000000000000'), null);
  });
  it('checks trimmed lines and rejects indented broken lines', () => {
    assert.equal(parseDmChannelId(`  DISCORD_DM_CHANNEL_ID=${ID}  \n`), ID);
    assert.equal(parseDmChannelId('  DISCORD_DM_CHANNEL_ID=abc'), null);
    assert.equal(parseDmChannelId('\tDISCORD_DM_CHANNEL_ID='), null);
  });
  it('rejects spaces around the equals sign', () => {
    assert.equal(parseDmChannelId(`DISCORD_DM_CHANNEL_ID = ${ID}`), null);
    assert.equal(parseDmChannelId(`DISCORD_DM_CHANNEL_ID= ${ID}`), null);
  });
  it('rejects duplicate keys even if one line is valid', () => {
    assert.equal(
      parseDmChannelId(`DISCORD_DM_CHANNEL_ID=${ID}\nDISCORD_DM_CHANNEL_ID=${ID}`),
      null,
    );
    assert.equal(parseDmChannelId(`DISCORD_DM_CHANNEL_ID=abc\nDISCORD_DM_CHANNEL_ID=${ID}`), null);
  });
  it('ignores commented-out lines', () => {
    assert.equal(parseDmChannelId(`# DISCORD_DM_CHANNEL_ID=${ID}\nA=1`), undefined);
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

  it('passes for a correct setup', posixOnly, () => {
    assert.deepEqual(checkDiscordSetup(home), []);
  });
  it('explains the template value', () => {
    writeFileSync(
      path.join(home, '.config', 'cc-setup', 'discord.env'),
      'DISCORD_USER_ID=000000000000000000\n',
    );
    assert.match(checkDiscordSetup(home).join('\n'), /template|placeholder/i);
  });
  it('rejects an invalid optional DISCORD_DM_CHANNEL_ID', () => {
    writeFileSync(
      path.join(home, '.config', 'cc-setup', 'discord.env'),
      `DISCORD_USER_ID=${ID}\nDISCORD_DM_CHANNEL_ID=abc\n`,
    );
    assert.match(checkDiscordSetup(home).join('\n'), /DISCORD_DM_CHANNEL_ID/);
  });
  it('rejects an oversized access.json', () => {
    writeFileSync(path.join(dir, 'access.json'), ' '.repeat(70 * 1024));
    assert.match(checkDiscordSetup(home).join('\n'), /access\.json/);
  });
  it('rejects a symlinked access.json', posixOnly, () => {
    rmSync(path.join(dir, 'access.json'));
    writeFileSync(path.join(home, 'real.json'), JSON.stringify(good));
    symlinkSync(path.join(home, 'real.json'), path.join(dir, 'access.json'));
    assert.match(checkDiscordSetup(home).join('\n'), /access\.json/);
  });
  it('rejects a FIFO as access.json without blocking', posixOnly, () => {
    rmSync(path.join(dir, 'access.json'));
    execFileSync('mkfifo', [path.join(dir, 'access.json')]);
    assert.match(checkDiscordSetup(home).join('\n'), /access\.json must be a regular file/);
  });
  it('rejects a symlinked token file', posixOnly, () => {
    rmSync(path.join(dir, '.env'));
    writeFileSync(path.join(home, 'real.env'), 'x');
    chmodSync(path.join(home, 'real.env'), 0o600);
    symlinkSync(path.join(home, 'real.env'), path.join(dir, '.env'));
    assert.notDeepEqual(checkPermissions(dir), []);
  });
  it('rejects a symlinked folder', posixOnly, () => {
    const link = path.join(home, 'link');
    symlinkSync(dir, link);
    assert.notDeepEqual(checkPermissions(link), []);
  });
  it('refuses to run on Windows with a clear message', () => {
    assert.match(checkPermissions(dir, 'win32').join('\n'), /WSL/);
  });
  it('rejects a folder owned by another user', posixOnly, () => {
    const uid = process.getuid;
    process.getuid = () => 0x7ffffff0;
    try {
      assert.match(checkPermissions(dir).join('\n'), /owner/);
    } finally {
      process.getuid = uid;
    }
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
