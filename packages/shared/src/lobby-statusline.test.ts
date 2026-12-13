import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOBBY_USAGE_FILE } from './lobby-types.js';
import { parseLobbyUsage } from './lobby.js';

// Skript und Schema müssen zusammenpassen: usage-5h.json muss von parseLobbyUsage akzeptiert werden.
const SCRIPT = fileURLToPath(
  new URL('../../../.claude/hooks/lobby-statusline.mjs', import.meta.url),
);

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-statusline-shared-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe('Statuszeilen-Skript entspricht parseLobbyUsage', () => {
  it('usage-5h.json wird vom Schema akzeptiert', () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 3600;
    const result = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify({
        rate_limits: { five_hour: { used_percentage: 22.6, resets_at: resetsAt } },
      }),
      env: { HOME: home, PATH: process.env['PATH'] },
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('5h 23 %\n');
    const dir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
    expect(readdirSync(dir)).toEqual([LOBBY_USAGE_FILE]);
    const text = readFileSync(path.join(dir, LOBBY_USAGE_FILE), 'utf8');
    expect(parseLobbyUsage(text, new Date())).toEqual({ v: 1, fiveHourPercent: 23, resetsAt });
  });
});
