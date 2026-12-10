import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BuildError, buildShowcase } from './build.js';

// Das Paket liegt eine Ebene über `src/` bzw. `dist/`. Ein optionales Argument ersetzt die
// Eingabe (z. B. `fixtures/demo`); die Ausgabe geht immer nach `dist/showcase`.
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = process.argv[2] === undefined ? packageRoot : path.resolve(process.argv[2]);
const outDir = path.join(packageRoot, 'dist', 'showcase');

try {
  const files = buildShowcase(root, outDir);
  process.stdout.write(`build: wrote ${String(files.length)} files to ${outDir}\n`);
} catch (error) {
  if (error instanceof BuildError) {
    error.problems.forEach((line) => process.stderr.write(`${line}\n`));
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write('build: unexpected error\n');
  }
  process.exitCode = 1;
}
