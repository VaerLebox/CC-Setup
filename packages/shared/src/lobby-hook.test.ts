import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOBBY_HOOK_EVENTS } from './lobby-types.js';
import { parseLobbyBoard, parseLobbyMemberRecord } from './lobby.js';

// Hook und Schema müssen zusammenpassen: jede vom Hook geschriebene Datei muss gültig sein.
const HOOK = fileURLToPath(new URL('../../../.claude/hooks/lobby-event.mjs', import.meta.url));

let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'lobby-shared-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

/** Führt den Hook aus und liefert den Inhalt aller entstandenen Dateien, sortiert nach Name. */
function runHookFiles(input: Record<string, unknown>): string[] {
  const result = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ session_id: 'sess-1', ...input }),
    env: { HOME: home, PATH: process.env['PATH'] },
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toBe('');
  const dir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
  return readdirSync(dir)
    .sort()
    .map((name) => readFileSync(path.join(dir, name), 'utf8'));
}

const EXTRA: Record<string, Record<string, unknown>> = {
  PreToolUse: { tool_name: 'Bash', tool_input: { command: 'pnpm test' } },
  PostToolUse: { tool_name: 'mcp__x__y' },
  PostToolUseFailure: { tool_name: 'Unbekannt' },
  PermissionRequest: { tool_name: 'Edit' },
  Notification: { notification_type: 'permission_prompt' },
  SubagentStart: { agent_id: 'a1', agent_type: 'backend' },
  SubagentStop: { agent_id: 'a1', agent_type: 'backend' },
  StopFailure: { error: 'nicht-in-der-liste' },
};

describe('Hook-Ausgabe entspricht parseLobbyMemberRecord', () => {
  for (const event of LOBBY_HOOK_EVENTS) {
    it(`${event}: Datei wird vom Schema akzeptiert`, () => {
      const texts = runHookFiles({ hook_event_name: event, ...EXTRA[event] });
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(parseLobbyMemberRecord(text, new Date())).not.toBeNull();
    });
  }

  it('Stop ohne Laufendes: nur die Sitzungsdatei, keine Merkdatei', () => {
    const texts = runHookFiles({ hook_event_name: 'Stop', background_tasks: [] });
    expect(texts).toHaveLength(1);
    expect(parseLobbyMemberRecord(texts[0] as string, new Date())?.marker).toBeUndefined();
  });

  it.each(['agents', 'checks'] as const)('Stop mit waitingOn %s: Datei gültig', (expected) => {
    const task =
      expected === 'agents'
        ? { type: 'subagent' }
        : { type: 'shell', command: 'gh pr checks 1 --watch' };
    const [text] = runHookFiles({ hook_event_name: 'Stop', background_tasks: [task] });
    expect(parseLobbyMemberRecord(text as string, new Date())?.waitingOn).toBe(expected);
  });
});

describe('Fragen-Board-Kommando entspricht parseLobbyBoard', () => {
  const COMMAND = fileURLToPath(new URL('../../../scripts/lobby-board.mjs', import.meta.url));
  const SESSION = 'c3849a6f-673f-4582-a281-3b484f2164fa';

  it('jede vom Kommando geschriebene Datei wird vom Schema akzeptiert', () => {
    const env = { HOME: home, PATH: process.env['PATH'], CLAUDE_CODE_SESSION_ID: SESSION };
    for (const [id, text] of [
      ['q1', 'Soll ich mergen?'],
      ['q2', 'Größe: ok (ja/nein)?'],
      ['q3', 'x'.repeat(60)],
    ] as const) {
      const result = spawnSync(process.execPath, [COMMAND, 'add', id, text], { env });
      expect(result.status).toBe(0);
    }
    const dir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
    const board = parseLobbyBoard(readFileSync(path.join(dir, `board-${SESSION}.json`), 'utf8'));
    expect(board?.entries.map((e) => e.id)).toEqual(['q1', 'q2', 'q3']);
  });
});
