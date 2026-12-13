import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOBBY_HOOK_EVENTS } from './lobby-types.js';
import { parseLobbyMemberRecord } from './lobby.js';

// Hook und Schema müssen zusammenpassen: jede vom Hook geschriebene Datei muss gültig sein.
const HOOK = fileURLToPath(new URL('../../../.claude/hooks/lobby-event.mjs', import.meta.url));

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-shared-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function runHook(input: Record<string, unknown>): string {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ session_id: 'sess-1', ...input }),
    env: { HOME: home, PATH: process.env['PATH'] },
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  const dir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
  const [name] = readdirSync(dir);
  return readFileSync(path.join(dir, name as string), 'utf8');
}

const EXTRA: Record<string, Record<string, unknown>> = {
  PreToolUse: { tool_name: 'Bash', tool_input: { command: 'pnpm test' } },
  PostToolUse: { tool_name: 'mcp__x__y' },
  PostToolUseFailure: { tool_name: 'Unbekannt' },
  PermissionRequest: { tool_name: 'Edit' },
  Notification: { notification_type: 'permission_prompt' },
  SubagentStart: { agent_id: 'a1', agent_type: 'backend' },
  StopFailure: { error: 'nicht-in-der-liste' },
};

describe('Hook-Ausgabe entspricht parseLobbyMemberRecord', () => {
  // SubagentStop (Grabstein) schreibt erst der Hook aus #213.
  for (const event of LOBBY_HOOK_EVENTS.filter((e) => e !== 'SubagentStop')) {
    it(`${event}: Datei wird vom Schema akzeptiert`, () => {
      const text = runHook({ hook_event_name: event, ...EXTRA[event] });
      expect(parseLobbyMemberRecord(text, new Date())).not.toBeNull();
    });
  }
});
