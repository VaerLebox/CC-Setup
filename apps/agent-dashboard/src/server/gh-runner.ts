import { execFile, type ExecFileOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';

export const GH_TIMEOUT_MS = 20_000;
export const GH_MAX_BUFFER = 5 * 1024 * 1024;

/** Positivliste: einzige erlaubte (lesende) gh-Aufrufe. Alle Argumente sind Konstanten. */
export const GH_REPO_VIEW = ['repo', 'view', '--json', 'nameWithOwner'] as const;
export const GH_ISSUE_LIST = [
  'issue',
  'list',
  '--state',
  'open',
  '--limit',
  '200',
  '--json',
  'number,title,labels,url,updatedAt',
] as const;
export const GH_PR_LIST = [
  'pr',
  'list',
  '--state',
  'open',
  '--limit',
  '200',
  '--json',
  'number,title,headRefName,isDraft,url,updatedAt,statusCheckRollup,isCrossRepository',
] as const;

const ALLOWED: readonly (readonly string[])[] = [GH_REPO_VIEW, GH_ISSUE_LIST, GH_PR_LIST];

export type GhFailure = 'rejected' | 'timeout' | 'overflow' | 'failed' | 'invalid' | 'not-found';

/** Fehler ohne Rohausgabe: nur die Kategorie ist bekannt. */
export class GhError extends Error {
  constructor(readonly category: GhFailure) {
    super(`gh ${category}`);
    this.name = 'GhError';
  }
}

const WINDOWS_EXTENSIONS = ['.exe', '.com'];

export interface ResolveGhOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  isFile?: (file: string) => boolean;
}

const isRegularFile = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * Sucht gh einmalig in PATH und liefert einen absoluten Pfad. Leere und relative PATH-Einträge
 * werden ignoriert; unter Windows zählen nur .exe/.com (kein .cmd/.bat, kein Repo-cwd).
 */
export function resolveGhPath(options: ResolveGhOptions = {}): string | undefined {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const isFile = options.isFile ?? isRegularFile;
  const lib = platform === 'win32' ? path.win32 : path.posix;
  const get = (name: string): string | undefined =>
    platform === 'win32'
      ? Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1]
      : env[name];
  const names =
    platform === 'win32'
      ? (get('PATHEXT') ?? '.COM;.EXE')
          .split(';')
          .map((ext) => ext.toLowerCase())
          .filter((ext) => WINDOWS_EXTENSIONS.includes(ext))
          .map((ext) => `gh${ext}`)
      : ['gh'];
  for (const dir of (get('PATH') ?? '').split(lib.delimiter)) {
    if (dir === '' || !lib.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = lib.join(dir, name);
      if (isFile(candidate)) return candidate;
    }
  }
  return undefined;
}

// Diese Variablen würden gh auf ein anderes Repo oder einen anderen Host umlenken.
const REMOVED_ENV = ['GH_REPO', 'GH_HOST'];

export type ExecFn = (
  file: string,
  args: string[],
  options: ExecFileOptions,
) => Promise<{ stdout: string }>;

/** Startet ohne Shell, schließt stdin; Fehler tragen nur die Kategorie (stderr wird verworfen). */
export const execFileNoShell: ExecFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { ...options, encoding: 'utf8' }, (error, stdout) => {
      if (error === null) {
        resolve({ stdout });
        return;
      }
      const code = (error as NodeJS.ErrnoException).code;
      const timedOut = (error as { killed?: boolean }).killed === true;
      reject(
        new GhError(
          code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
            ? 'overflow'
            : timedOut
              ? 'timeout'
              : 'failed',
        ),
      );
    });
    // execFile hat keine stdio-Option; stdin wird daher hier geschlossen (D-3).
    child.stdin?.end();
  });

export interface GhRunnerOptions {
  /** Fester Repo-Pfad; gh ermittelt das Repo daraus (kein --repo). */
  cwd: string;
  exec?: ExecFn;
  file?: string;
  env?: NodeJS.ProcessEnv;
}

/** Liefert den geparsten JSON-Stdout eines erlaubten gh-Aufrufs. */
export function createGhRunner(
  options: GhRunnerOptions,
): (args: readonly string[]) => Promise<unknown> {
  const exec = options.exec ?? execFileNoShell;
  const baseEnv = options.env ?? process.env;
  // Einmalig beim Start aufgelöst, nie über das cwd (Repo) gesucht.
  const file = options.file ?? resolveGhPath({ env: baseEnv });
  const childEnv = Object.fromEntries(
    Object.entries(baseEnv).filter(([key]) => !REMOVED_ENV.includes(key.toUpperCase())),
  );
  return async (args) => {
    const allowed = ALLOWED.some(
      (list) => list.length === args.length && list.every((arg, i) => arg === args[i]),
    );
    if (!allowed) throw new GhError('rejected');
    if (file === undefined || !path.isAbsolute(file)) throw new GhError('not-found');
    const { stdout } = await exec(file, [...args], {
      cwd: options.cwd,
      timeout: GH_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: GH_MAX_BUFFER,
      windowsHide: true,
      env: {
        ...childEnv,
        GH_PROMPT_DISABLED: '1',
        GH_PAGER: '',
        NO_COLOR: '1',
      },
    });
    try {
      return JSON.parse(stdout) as unknown;
    } catch {
      throw new GhError('invalid');
    }
  };
}
