import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScreenshot } from './screenshot.js';

// Das Paket liegt eine Ebene über `src/` bzw. `dist/`.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

process.exitCode = runScreenshot(process.argv.slice(2), packageRoot, (line) => {
  process.stdout.write(`${line}\n`);
});
