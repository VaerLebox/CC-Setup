import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLOCK_PERCENT, WARN_PERCENT, evaluate } from './usage-brake.mjs';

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

  const runBrake = () => spawnSync(process.execPath, [BRAKE], { env, encoding: 'utf8' });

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
