import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSnapshot,
  isValidRepo,
  type AgentInfo,
  type DashboardSnapshot,
  type SourceError,
} from '@cc-setup/shared';
import { readAgents } from './agents.js';
import {
  GhError,
  GH_ISSUE_LIST,
  GH_PR_LIST,
  GH_REPO_VIEW,
  createGhRunner,
  type GhFailure,
} from './gh-runner.js';

export const GITHUB_CACHE_MS = 60_000;

// Repo-Wurzel aus dem Pfad des Pakets (src/server bzw. dist/server), nie aus Anfrage oder cwd.
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

// Fester Meldungskatalog (I-2): keine Rohausgaben, Pfade oder Tokens.
const GITHUB_MESSAGES: Record<GhFailure, string> = {
  rejected: 'GitHub-Abfrage nicht erlaubt',
  timeout: 'GitHub hat nicht rechtzeitig geantwortet',
  overflow: 'GitHub-Antwort ist zu groß',
  failed: 'GitHub ist nicht erreichbar oder gh ist nicht angemeldet',
  invalid: 'GitHub-Antwort ist ungültig',
};
const REPO_INVALID_MESSAGE = 'Repository-Name von GitHub ist ungültig';
const AGENTS_MESSAGE = 'Agentenliste konnte nicht gelesen werden';

interface GithubData {
  repo: string;
  issues: unknown;
  pullRequests: unknown;
  errors: SourceError[];
}

export interface SnapshotSourceOptions {
  repoRoot?: string;
  runGh?: (args: readonly string[]) => Promise<unknown>;
  readAgentList?: (repoRoot: string) => Promise<AgentInfo[]>;
  now?: () => number;
  /** Nur Fehlerkategorien, nie Details. */
  log?: (message: string) => void;
}

/** Baut die Snapshot-Funktion: GitHub-Daten höchstens alle 60 s, ein gemeinsamer gh-Lauf. */
export function createSnapshotSource(
  options: SnapshotSourceOptions = {},
): () => Promise<DashboardSnapshot> {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const runGh = options.runGh ?? createGhRunner({ cwd: repoRoot });
  const readAgentList = options.readAgentList ?? readAgents;
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);

  const category = (failure: unknown): GhFailure =>
    failure instanceof GhError ? failure.category : 'failed';

  const fail = (errors: SourceError[], failure: unknown): void => {
    const kind = category(failure);
    log(`source error: github/${kind}`);
    const message = GITHUB_MESSAGES[kind];
    if (!errors.some((e) => e.message === message)) errors.push({ source: 'github', message });
  };

  async function collect(): Promise<GithubData> {
    const errors: SourceError[] = [];
    let repo = 'unknown/unknown';
    try {
      const view = (await runGh(GH_REPO_VIEW)) as { nameWithOwner?: unknown } | null;
      if (!isValidRepo(view?.nameWithOwner)) {
        log('source error: github/repo');
        errors.push({ source: 'github', message: REPO_INVALID_MESSAGE });
        return { repo, issues: [], pullRequests: [], errors };
      }
      repo = view.nameWithOwner;
    } catch (failure) {
      fail(errors, failure);
      return { repo, issues: [], pullRequests: [], errors };
    }
    // Nacheinander, damit höchstens ein gh-Lauf gleichzeitig läuft.
    let issues: unknown = [];
    let pullRequests: unknown = [];
    try {
      issues = await runGh(GH_ISSUE_LIST);
    } catch (failure) {
      fail(errors, failure);
    }
    try {
      pullRequests = await runGh(GH_PR_LIST);
    } catch (failure) {
      fail(errors, failure);
    }
    return { repo, issues, pullRequests, errors };
  }

  let cached: { at: number; data: Promise<GithubData> } | undefined;
  const github = (): Promise<GithubData> => {
    if (cached === undefined || now() - cached.at >= GITHUB_CACHE_MS) {
      cached = { at: now(), data: collect() };
    }
    return cached.data;
  };

  return async () => {
    const errors: SourceError[] = [];
    let agents: AgentInfo[] = [];
    try {
      agents = await readAgentList(repoRoot);
    } catch {
      log('source error: agents/read');
      errors.push({ source: 'agents', message: AGENTS_MESSAGE });
    }
    const data = await github();
    return buildSnapshot({
      repo: data.repo,
      generatedAt: new Date(now()).toISOString(),
      agents,
      issues: data.issues,
      pullRequests: data.pullRequests,
      errors: [...errors, ...data.errors],
    });
  };
}
