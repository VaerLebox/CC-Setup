import {
  DASHBOARD_SNAPSHOT_VERSION,
  type AgentInfo,
  type AgentStatus,
  type DashboardSnapshot,
  type SourceError,
  type WorkItem,
} from './dashboard-types.js';
import {
  issueNumberFromBranch,
  parseIssueEntries,
  parsePullRequestEntries,
  type ParsedEntry,
} from './github.js';

export interface SnapshotInput {
  /** "owner/name" */
  repo: string;
  generatedAt: string;
  /** Bekannte Agenten aus `.claude/agents/` */
  agents: AgentInfo[];
  /** Rohe Ausgabe von `gh issue list --json number,title,labels,url,updatedAt` */
  issues: unknown;
  /** Rohe Ausgabe von `gh pr list --json …,headRefName,isCrossRepository,…` */
  pullRequests: unknown;
  errors?: SourceError[];
}

const AGENT_LABEL = /^agent:([a-z][a-z0-9-]{0,39})$/;

function agentNamesFromLabels(labels: string[], known: ReadonlySet<string>): string[] {
  const names = new Set<string>();
  for (const label of labels) {
    const name = AGENT_LABEL.exec(label)?.[1];
    if (name !== undefined && known.has(name)) {
      names.add(name);
    }
  }
  return [...names];
}

function agentsForPullRequest(
  pr: ParsedEntry,
  issueAgents: ReadonlyMap<number, string[]>,
): string[] {
  if (pr.isCrossRepository || pr.headRefName === null) {
    return [];
  }
  const issueNumber = issueNumberFromBranch(pr.headRefName);
  return issueNumber === null ? [] : (issueAgents.get(issueNumber) ?? []);
}

/**
 * Baut den Snapshot: Issues über `agent:<name>`-Labels bekannter Agenten, PRs über die
 * Issue-Nummer im Branchnamen. Nicht zuordenbare Einträge landen in `unassigned`.
 */
export function buildSnapshot(input: SnapshotInput): DashboardSnapshot {
  const known = new Set(input.agents.map((agent) => agent.name));
  const issues = parseIssueEntries(input.issues, input.repo);
  const prs = parsePullRequestEntries(input.pullRequests, input.repo);

  const issueAgents = new Map<number, string[]>();
  for (const issue of issues) {
    issueAgents.set(issue.item.number, agentNamesFromLabels(issue.labels, known));
  }

  const statuses = new Map<string, AgentStatus>(
    input.agents.map((agent) => [agent.name, { agent, issues: [], pullRequests: [] }]),
  );
  const unassigned: WorkItem[] = [];

  const place = (item: WorkItem, names: string[]): void => {
    if (names.length === 0) {
      unassigned.push(item);
      return;
    }
    for (const name of names) {
      const status = statuses.get(name);
      (item.kind === 'issue' ? status?.issues : status?.pullRequests)?.push(item);
    }
  };

  for (const issue of issues) {
    place(issue.item, issueAgents.get(issue.item.number) ?? []);
  }
  for (const pr of prs) {
    place(pr.item, agentsForPullRequest(pr, issueAgents));
  }

  return {
    version: DASHBOARD_SNAPSHOT_VERSION,
    generatedAt: input.generatedAt,
    repo: input.repo,
    agents: [...statuses.values()],
    unassigned,
    errors: input.errors ?? [],
  };
}
