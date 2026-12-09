#!/usr/bin/env node
// Stop-Hook der umsetzenden Agenten: Ein Agent darf erst "fertig" melden,
// wenn Format, Lint, Typen, Tests (mit Abdeckung) und Build lokal grün sind.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { checkPrerequisites } from './verify-prereqs.mjs';

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (data += chunk));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(data);
  } catch {
    // ohne Eingabe im aktuellen Verzeichnis prüfen
  }
  // Zweiter Stopp-Versuch nach einem Block: nicht endlos festhalten.
  if (input.stop_hook_active) process.exit(0);

  const cwd = input.cwd ?? process.cwd();
  const block = (reason) => {
    process.stdout.write(JSON.stringify({ decision: 'block', reason }));
    process.exit(0);
  };

  if (!existsSync(path.join(cwd, 'package.json'))) process.exit(0);
  const pnpmCheck = spawnSync('pnpm', ['--version'], {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 60 * 1000,
  });
  const prerequisiteProblem = checkPrerequisites({
    pnpmAvailable: pnpmCheck.status === 0,
    nodeModulesExists: existsSync(path.join(cwd, 'node_modules')),
  });
  if (prerequisiteProblem) block(prerequisiteProblem);

  const result = spawnSync('pnpm', ['run', 'verify'], {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    timeout: 9 * 60 * 1000,
  });
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      .trim()
      .split('\n')
      .slice(-40)
      .join('\n');
    block(`\`pnpm verify\` schlägt fehl. Behebe die Fehler, bevor du fertig meldest:\n${output}`);
  }
  process.exit(0);
});
