/** Version des Snapshot-Formats; bei inkompatiblen Änderungen erhöhen. */
export const DASHBOARD_SNAPSHOT_VERSION = 1;

/** Ein Agent aus `.claude/agents/<name>.md`. */
export interface AgentInfo {
  /** Frontmatter `name`, Format /^[a-z][a-z0-9-]{0,39}$/ */
  name: string;
  /** Frontmatter `description` (Rolle), auf 500 Zeichen gekürzt */
  description: string;
  model?: string;
  color?: string;
}

/** Zusammengefasster Zustand aller Checks eines PRs. */
export type CheckState = 'success' | 'failure' | 'pending' | 'none';

export interface WorkItem {
  kind: 'issue' | 'pr';
  number: number;
  /** Nicht vertrauenswürdig: nur als Text rendern; bereinigt und auf 300 Zeichen gekürzt */
  title: string;
  /** Immer ein geprüfter Link auf dieses Issue bzw. diesen PR im eigenen Repo */
  url: string;
  /** Nur PRs */
  isDraft?: boolean;
  /** Issues immer 'none' */
  checks: CheckState;
  /** ISO 8601 */
  updatedAt: string;
}

export interface AgentStatus {
  agent: AgentInfo;
  issues: WorkItem[];
  pullRequests: WorkItem[];
}

export type DataSource = 'agents' | 'github' | 'activity';

export interface SourceError {
  source: DataSource;
  /** Kurze Meldung ohne Pfade, Tokens oder Rohausgaben */
  message: string;
}

export interface DashboardSnapshot {
  version: typeof DASHBOARD_SNAPSHOT_VERSION;
  /** ISO 8601, Zeitpunkt der letzten erfolgreichen Sammlung */
  generatedAt: string;
  /** "owner/name" */
  repo: string;
  agents: AgentStatus[];
  /** Issues/PRs ohne zuordenbares `agent:`-Label */
  unassigned: WorkItem[];
  errors: SourceError[];
}
