import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { parseAgentFrontmatter, type AgentInfo } from '@cc-setup/shared';

export const MAX_AGENT_FILES = 50;
export const MAX_AGENT_FILE_BYTES = 64 * 1024;
// Auf Windows nicht definiert; dort prüft readSmallFile nach dem Öffnen auf Symlinks.
const NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const NONBLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;
const AGENT_FILE = /^[a-z][a-z0-9-]{0,39}\.md$/;

export interface AgentsResult {
  agents: AgentInfo[];
  /** Anzahl Dateien, die nicht gelesen werden konnten (übersprungen). */
  unreadable: number;
}

/** Fehler beim Öffnen, die "keine normale Datei" bedeuten (Symlink, Ordner), kein Lesefehler. */
function isNotRegularFile(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ELOOP' || code === 'EISDIR';
}

/**
 * Öffnet die Datei genau einmal und prüft nur das Handle (fstat); null bei Symlink, Nicht-Datei
 * oder zu großer Datei. Liest höchstens 64 KB + 1 Byte.
 */
async function readSmallFile(file: string): Promise<string | null> {
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (error) {
    if (isNotRegularFile(error)) return null;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_AGENT_FILE_BYTES) return null;
    // Ohne O_NOFOLLOW (Windows): Symlink erst nach dem Öffnen erkennen, danach kein Pfadzugriff mehr.
    if (NOFOLLOW === 0 && (await lstat(file)).isSymbolicLink()) return null;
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
      const text = await readSmallFile(file);
      const agent = text === null ? null : parseAgentFrontmatter(text);
      if (agent !== null) agents.push(agent);
    } catch {
      unreadable++;
    }
  }
  return { agents, unreadable };
}
