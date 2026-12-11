import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { parseAgentFrontmatter, type AgentInfo } from '@cc-setup/shared';

export const MAX_AGENT_FILES = 50;
export const MAX_AGENT_FILE_BYTES = 64 * 1024;
// Auf Windows nicht definiert; dort schützt nur der lstat-Vorabcheck.
const NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const AGENT_FILE = /^[a-z][a-z0-9-]{0,39}\.md$/;

export interface AgentsResult {
  agents: AgentInfo[];
  /** Anzahl Dateien, die nicht gelesen werden konnten (übersprungen). */
  unreadable: number;
}

/** Liest höchstens 64 KB + 1 Byte aus dem geöffneten Handle; null bei zu großer Datei. */
async function readSmallFile(file: string): Promise<string | null> {
  const handle = await open(file, constants.O_RDONLY | NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_AGENT_FILE_BYTES) return null;
    const buffer = Buffer.alloc(MAX_AGENT_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return length > MAX_AGENT_FILE_BYTES ? null : buffer.toString('utf8', 0, length);
  } finally {
    await handle.close();
  }
}

/**
 * Liest `<repoRoot>/.claude/agents/*.md`: nur gültige Namen, keine Symlinks, begrenzte Größe.
 * Eine nicht lesbare Datei wird übersprungen und gezählt; der Ordner selbst muss lesbar sein.
 */
export async function readAgents(repoRoot: string): Promise<AgentsResult> {
  const dir = path.join(repoRoot, '.claude', 'agents');
  const names = (await readdir(dir)).filter((name) => AGENT_FILE.test(name)).sort();
  const agents: AgentInfo[] = [];
  let unreadable = 0;
  for (const name of names.slice(0, MAX_AGENT_FILES)) {
    const file = path.join(dir, name);
    try {
      if (!(await lstat(file)).isFile()) continue;
      const text = await readSmallFile(file);
      const agent = text === null ? null : parseAgentFrontmatter(text);
      if (agent !== null) agents.push(agent);
    } catch {
      unreadable++;
    }
  }
  return { agents, unreadable };
}
