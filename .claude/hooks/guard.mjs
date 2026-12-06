#!/usr/bin/env node
// PreToolUse-Hook: blockiert gefährliche Befehle und schützt die Regeldateien.
import { execFileSync } from 'node:child_process';
import { evaluate } from './guard-rules.mjs';

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data));
  });
}

function currentBranch(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function respond(result) {
  if (!result) process.exit(0);
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: result.decision,
        permissionDecisionReason: result.reason,
      },
    }),
  );
  process.exit(0);
}

try {
  const input = JSON.parse(await readStdin());
  respond(evaluate(input, { currentBranch: currentBranch(input.cwd ?? process.cwd()) }));
} catch (error) {
  // Im Zweifel blockieren: ein kaputter Wächter darf nichts durchlassen.
  respond({
    decision: 'deny',
    reason: `Sicherheits-Hook konnte die Eingabe nicht prüfen: ${error}`,
  });
}
