import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_PERCENT, DISCORD_TOOLS, WARN_PERCENT, evaluate } from './usage-brake.mjs';

const BRAKE = fileURLToPath(new URL('./usage-brake.mjs', import.meta.url));
const STATUSLINE = fileURLToPath(new URL('./lobby-statusline.mjs', import.meta.url));
const SETTINGS = fileURLToPath(new URL('../settings.json', import.meta.url));

const nowSec = () => Math.floor(Date.now() / 1000);
const record = (percent, resetsAt) => JSON.stringify({ v: 1, sevenDayPercent: percent, resetsAt });

describe('evaluate', () => {
  const now = Date.now();
  const future = nowSec() + 3600;

  it('unter der Warnschwelle: keine Ausgabe', () => {
    assert.equal(evaluate(record(WARN_PERCENT - 1, future), now), null);
  });
  it('ab Warnschwelle: Zusatzkontext ohne Ablehnung', () => {
    const out = evaluate(record(WARN_PERCENT, future), now).hookSpecificOutput;
    assert.equal(out.hookEventName, 'PreToolUse');
    assert.match(out.additionalContext, /keine neuen Agenten/);
    assert.equal(out.permissionDecision, undefined);
  });
  it('ab Sperrschwelle: Ablehnung mit deutscher Begründung', () => {
    const out = evaluate(record(BLOCK_PERCENT, future), now).hookSpecificOutput;
    assert.equal(out.permissionDecision, 'deny');
    assert.match(out.permissionDecisionReason, /Wochenlimit/);
  });
  it('unbekannte Werte blockieren nie', () => {
    for (const text of [
      'kaputt',
      'null',
      '{}',
      record(101, future),
      record(-1, future),
      record('99', future),
      record(99, nowSec() - 10),
      record(99, 1.5),
      record(99, nowSec() + 8 * 86400),
    ]) {
      assert.equal(evaluate(text, now), null, text);
    }
  });
});

describe('Skript und Statuszeile', () => {
  let home;
  let env;
  let dir;
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'usage-brake-'));
    env = { HOME: home, PATH: process.env.PATH };
    dir = path.join(home, '.local', 'state', 'cc-setup', 'lobby');
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const runBrake = (toolName = 'Bash') =>
    spawnSync(process.execPath, [BRAKE], {
      env,
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: toolName }),
    });
  const writeWeek = (percent) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'usage-7d.json'), record(percent, nowSec() + 3600));
  };

  it('ohne Datei: Exit 0, keine Ausgabe', () => {
    const r = runBrake();
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
  });

  it(
    'Statuszeile speichert seven_day, Hook lehnt bei 96 % ab',
    { skip: process.platform === 'win32' },
    () => {
      const input = {
        rate_limits: { seven_day: { used_percentage: 96, resets_at: nowSec() + 86400 } },
      };
      spawnSync(process.execPath, [STATUSLINE], { input: JSON.stringify(input), env });
      const saved = JSON.parse(readFileSync(path.join(dir, 'usage-7d.json'), 'utf8'));
      assert.equal(saved.sevenDayPercent, 96);
      const out = JSON.parse(runBrake().stdout);
      assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
    },
  );

  it('Statuszeile verwirft ungültiges seven_day', { skip: process.platform === 'win32' }, () => {
    const input = {
      rate_limits: { seven_day: { used_percentage: 150, resets_at: nowSec() + 60 } },
    };
    spawnSync(process.execPath, [STATUSLINE], { input: JSON.stringify(input), env });
    assert.equal(runBrake().stdout, '');
  });

  it('Discord-Werkzeuge werden bei der Sperre ausgenommen', () => {
    writeWeek(99);
    assert.equal(DISCORD_TOOLS.length, 4);
    for (const tool of DISCORD_TOOLS) assert.equal(runBrake(tool).stdout, '', tool);
    const out = JSON.parse(runBrake('Bash').stdout);
    assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
  });

  it('Warnung hängt an jedem Tool-Aufruf, auch an Discord-Werkzeugen', () => {
    writeWeek(92);
    const out = JSON.parse(runBrake(DISCORD_TOOLS[0]).stdout);
    assert.match(out.hookSpecificOutput.additionalContext, /Wochenlimit/);
  });

  it(
    'Statuszeile löscht usage-7d.json, wenn seven_day fehlt',
    { skip: process.platform === 'win32' },
    () => {
      writeWeek(99);
      const input = {
        rate_limits: { five_hour: { used_percentage: 5, resets_at: nowSec() + 3600 } },
      };
      spawnSync(process.execPath, [STATUSLINE], { input: JSON.stringify(input), env });
      assert.equal(existsSync(path.join(dir, 'usage-7d.json')), false);
      assert.equal(runBrake().stdout, '');
    },
  );

  it(
    'Statuszeile löscht usage-7d.json, wenn seven_day ungültig ist',
    { skip: process.platform === 'win32' },
    () => {
      writeWeek(99);
      const input = {
        rate_limits: { seven_day: { used_percentage: 'x', resets_at: nowSec() + 3600 } },
      };
      spawnSync(process.execPath, [STATUSLINE], { input: JSON.stringify(input), env });
      assert.equal(existsSync(path.join(dir, 'usage-7d.json')), false);
    },
  );

  it(
    'Statuszeile rundet Wochenprozent ab (94,6 wird 94)',
    { skip: process.platform === 'win32' },
    () => {
      const input = {
        rate_limits: { seven_day: { used_percentage: 94.6, resets_at: nowSec() + 86400 } },
      };
      spawnSync(process.execPath, [STATUSLINE], { input: JSON.stringify(input), env });
      const saved = JSON.parse(readFileSync(path.join(dir, 'usage-7d.json'), 'utf8'));
      assert.equal(saved.sevenDayPercent, 94);
    },
  );

  it('kaputte Datei: nicht blockieren', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'usage-7d.json'), '{{');
    assert.equal(runBrake().stdout, '');
  });
});

describe('settings.json', () => {
  it('trägt die Bremse als PreToolUse-Hook für alle Werkzeuge ein', () => {
    const { hooks } = JSON.parse(readFileSync(SETTINGS, 'utf8'));
    const entry = hooks.PreToolUse.find((h) =>
      h.hooks.some((x) => x.command.includes('usage-brake.mjs')),
    );
    assert.ok(entry);
    assert.ok(entry.matcher === undefined || entry.matcher === '' || entry.matcher === '*');
  });
});
