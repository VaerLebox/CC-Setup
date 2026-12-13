import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SETTINGS = fileURLToPath(new URL('../settings.json', import.meta.url));

describe('Erlaubnisregeln in settings.json', () => {
  it('erlaubt genau lobby-board.mjs mit Argumenten, keine anderen Skripte', () => {
    const { allow } = JSON.parse(readFileSync(SETTINGS, 'utf8')).permissions;
    const nodeScriptRules = allow.filter((rule) => rule.startsWith('Bash(node scripts/'));
    assert.deepEqual(nodeScriptRules, ['Bash(node scripts/lobby-board.mjs *)']);
  });
});
