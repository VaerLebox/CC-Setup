import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from './check-files.js';

// Das Paket liegt eine Ebene über `src/` bzw. `dist/`. Ein optionales Argument ersetzt es (Tests).
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = process.argv[2] === undefined ? packageRoot : path.resolve(process.argv[2]);

process.exitCode = runCheck(root, (line) => {
  process.stdout.write(`${line}\n`);
});
