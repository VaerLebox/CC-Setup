import { execFile, type ExecFileOptions } from 'node:child_process';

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

export type GhFailure = 'rejected' | 'timeout' | 'overflow' | 'failed' | 'invalid';

/** Fehler ohne Rohausgabe: nur die Kategorie ist bekannt. */
export class GhError extends Error {
  constructor(readonly category: GhFailure) {
    super(`gh ${category}`);
    this.name = 'GhError';
  }
}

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
  return async (args) => {
    const allowed = ALLOWED.some(
      (list) => list.length === args.length && list.every((arg, i) => arg === args[i]),
    );
    if (!allowed) throw new GhError('rejected');
    const { stdout } = await exec(options.file ?? 'gh', [...args], {
      cwd: options.cwd,
      timeout: GH_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: GH_MAX_BUFFER,
      windowsHide: true,
      env: {
        ...(options.env ?? process.env),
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
