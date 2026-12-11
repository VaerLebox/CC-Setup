import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseAgentFrontmatter, type AgentInfo } from '@cc-setup/shared';

export const MAX_AGENT_FILES = 50;
export const MAX_AGENT_FILE_BYTES = 64 * 1024;
const AGENT_FILE = /^[a-z][a-z0-9-]{0,39}\.md$/;

/** Liest `<repoRoot>/.claude/agents/*.md`: nur gültige Namen, keine Symlinks, begrenzte Größe. */
export async function readAgents(repoRoot: string): Promise<AgentInfo[]> {
  const dir = path.join(repoRoot, '.claude', 'agents');
  const names = (await readdir(dir)).filter((name) => AGENT_FILE.test(name)).sort();
  const agents: AgentInfo[] = [];
  for (const name of names.slice(0, MAX_AGENT_FILES)) {
    const file = path.join(dir, name);
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_AGENT_FILE_BYTES) continue;
    const agent = parseAgentFrontmatter(await readFile(file, 'utf8'));
    if (agent !== null) agents.push(agent);
  }
  return agents;
}
