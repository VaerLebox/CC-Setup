import fs from 'node:fs';
import path from 'node:path';
import {
  formatReport,
  loadPortfolio,
  type CheckReport,
  type LoadedPortfolio,
} from './check-files.js';
import { checkShowcaseFiles } from './showcase.js';

/** Das Bauen bricht ab; die Meldungen enthalten nur maskierte Auszüge und Pfade. */
export class BuildError extends Error {
  constructor(readonly problems: string[]) {
    super(`build failed (${String(problems.length)} problems)`);
    this.name = 'BuildError';
  }
}

function writeTree(outDir: string, files: ReadonlyMap<string, Buffer>): void {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const [name, content] of files) {
    const target = path.join(outDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

/**
 * Liest eine Datei über einen Deskriptor: Typ-Prüfung und Lesen betreffen dieselbe Datei, sie kann
 * dazwischen nicht ausgetauscht werden. Symlinks (O_NOFOLLOW) und Sonderdateien: `undefined`.
 */
function readRegularFile(file: string): Buffer | undefined {
  const noFollow = (fs.constants.O_NOFOLLOW as number | undefined) ?? 0;
  const nonBlock = (fs.constants.O_NONBLOCK as number | undefined) ?? 0;
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | noFollow | nonBlock);
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : undefined;
  } catch {
    return undefined; // Symlink (ELOOP), verschwunden oder nicht lesbar: kein reguläres Lesen
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

/** Liest die Ausgabe von der Platte zurück; Symlinks und Sonderdateien sind ein Fehler. */
function readTree(outDir: string, errors: string[]): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (relative: string): void => {
    const folder = path.join(outDir, ...relative.split('/').filter(Boolean));
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const file = path.join(outDir, ...name.split('/'));
      if (entry.isDirectory()) {
        walk(name);
      } else {
        const content = entry.isFile() ? readRegularFile(file) : undefined;
        if (content === undefined) {
          errors.push(`${name}: is not a regular file.`);
        } else {
          files.set(name, content);
        }
      }
    }
  };
  walk('');
  return files;
}

/**
 * Stellt das Schaufenster zusammen (ADR 0005, Abschnitt 5): führt `check` aus, kopiert genau die
 * veröffentlichten Dateien nach `outDir` (ein vorhandener Ordner wird ersetzt), liest die Ausgabe
 * zurück und prüft sie noch einmal mit allen Regeln. `meta.json` wird nie kopiert. Bei einem
 * Fehler im Nachtest wird die Ausgabe wieder gelöscht.
 */
export function buildShowcase(root: string, outDir: string): string[] {
  const loaded = loadPortfolio(root);
  const { report } = loaded;
  if (report.errors.length + report.findings.length > 0) {
    throw new BuildError(formatReport(report));
  }
  try {
    return buildChecked(loaded, outDir);
  } catch (error) {
    fs.rmSync(outDir, { recursive: true, force: true }); // auch bei unerwarteten Fehlern aufräumen
    throw error;
  }
}

function buildChecked(loaded: LoadedPortfolio, outDir: string): string[] {
  writeTree(outDir, loaded.files);
  const recheck: CheckReport = { findings: [], errors: [] };
  const written = readTree(outDir, recheck.errors);
  for (const [name, content] of loaded.files) {
    if (!written.get(name)?.equals(content)) {
      recheck.errors.push(`${name}: output differs from the checked input.`);
    }
  }
  for (const name of written.keys()) {
    if (!loaded.files.has(name)) {
      recheck.errors.push(`${name}: unexpected file in the output.`);
    }
  }
  recheck.findings.push(
    ...checkShowcaseFiles(written, loaded.manifest, loaded.metas, recheck.errors),
  );
  if (recheck.errors.length + recheck.findings.length > 0) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw new BuildError(formatReport(recheck));
  }
  return [...loaded.files.keys()].sort();
}
