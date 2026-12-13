import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { BackendCommand } from './client.js';

/** Einzige Stelle mit Tauri-Zugriff: Befehle `fetch_lobby`/`play_alert` und `minimize`/`close`. */
export function callBackend(
  command: BackendCommand,
  args?: Record<string, unknown>,
): Promise<unknown> {
  return invoke(command, args);
}

export async function playAlert(): Promise<void> {
  await invoke('play_alert');
}

export function hideWindow(): Promise<void> {
  return getCurrentWindow().minimize();
}

export function closeWindow(): Promise<void> {
  return getCurrentWindow().close();
}
