import { beforeEach, describe, expect, it, vi } from 'vitest';

const minimize = vi.fn(() => Promise.resolve());
const invoke = vi.fn(() => Promise.resolve('result'));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ minimize }) }));

const { callBackend, hideWindow, playAlert } = await import('./tauri.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('tauri wrapper', () => {
  it('hides the window with minimize()', async () => {
    await hideWindow();
    expect(minimize).toHaveBeenCalledTimes(1);
  });

  it('calls play_alert without parameters', async () => {
    await playAlert();
    expect(invoke).toHaveBeenCalledWith('play_alert');
  });

  it('forwards backend calls', async () => {
    expect(await callBackend('fetch_lobby', { etag: null })).toBe('result');
    expect(invoke).toHaveBeenCalledWith('fetch_lobby', { etag: null });
  });
});
