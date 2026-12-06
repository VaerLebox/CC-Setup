#!/usr/bin/env node
// PostToolUse-Hook: formatiert geänderte Dateien mit Prettier. Blockiert nie.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (data += chunk));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(data);
    const file = input?.tool_input?.file_path;
    if (!file || !existsSync(file)) return;
    const candidates = [input.cwd, process.env.CLAUDE_PROJECT_DIR].filter(Boolean);
    for (const dir of candidates) {
      const bin = path.join(
        dir,
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'prettier.cmd' : 'prettier',
      );
      if (existsSync(bin)) {
        spawnSync(bin, ['--write', '--ignore-unknown', file], {
          stdio: 'ignore',
          shell: process.platform === 'win32',
        });
        return;
      }
    }
  } catch {
    // Formatieren ist Komfort, kein Gate: Fehler ignorieren.
  }
});
