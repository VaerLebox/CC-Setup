import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPull } from './pull.js';

// Das Paket liegt eine Ebene über `src/` bzw. `dist/`.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

process.exitCode = await runPull(
  process.argv.slice(2),
  { packageRoot, home: os.homedir() },
  (line) => {
    process.stdout.write(`${line}\n`);
  },
);
