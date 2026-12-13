import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PollResult } from './client.js';
import { ACTIVE_INTERVAL_MS, HIDDEN_INTERVAL_MS, startLobbyController } from './controller.js';
import { member } from './fixtures.test-helper.js';
import type { LobbyView } from './validate.js';

const viewOf = (...active: ReturnType<typeof member>[]): LobbyView => ({ active, idle: [] });
const changed = (view: LobbyView, etag: string | null = '"e"'): PollResult => ({
  kind: 'changed',
  etag,
  view,
});
const working = member({ key: 'agent:a' });
const permission = member({ key: 'agent:a', state: 'permission', activity: 'needs-you' });

function setup(results: PollResult[], hidden = false) {
  const queue = [...results];
  const unchanged: PollResult = { kind: 'unchanged' };
  const poll = vi.fn<(etag: string | null) => Promise<PollResult>>(() =>
    Promise.resolve(queue.shift() ?? unchanged),
  );
  const deps = {
    poll,
    playAlert: vi.fn(() => Promise.resolve()),
    onView: vi.fn(),
    onConnection: vi.fn(),
    isHidden: vi.fn(() => hidden),
    now: () => Date.now(),
  };
  return { deps, stop: startLobbyController(deps) };
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-12T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('startLobbyController', () => {
  it('polls immediately and then every second', async () => {
    const { deps, stop } = setup([]);
    await tick(0);
    expect(deps.poll).toHaveBeenCalledTimes(1);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.poll).toHaveBeenCalledTimes(2);
    stop();
  });

  it('polls only every 5 seconds while minimized', async () => {
    const { deps, stop } = setup([], true);
    await tick(0);
    await tick(HIDDEN_INTERVAL_MS - 1);
    expect(deps.poll).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(deps.poll).toHaveBeenCalledTimes(2);
    stop();
  });

  it('reports the view and the connection once', async () => {
    const view = viewOf(working);
    const { deps, stop } = setup([changed(view)]);
    await tick(0);
    expect(deps.onView).toHaveBeenCalledWith(view);
    expect(deps.onConnection).toHaveBeenCalledTimes(1);
    expect(deps.onConnection).toHaveBeenCalledWith(true);
    stop();
  });

  it('sends the stored ETag on the next poll', async () => {
    const { deps, stop } = setup([changed(viewOf(working), '"v1"')]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.poll).toHaveBeenLastCalledWith('"v1"');
    stop();
  });

  it('does not report anything on 304 (nothing is redrawn)', async () => {
    const { deps, stop } = setup([changed(viewOf(working)), { kind: 'unchanged' }]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.onView).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not report an equal answer with a new ETag again (generatedAt excluded)', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"a"'),
      changed(viewOf(working), '"b"'),
    ]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.poll).toHaveBeenCalledTimes(2);
    expect(deps.onView).toHaveBeenCalledTimes(1);
    stop();
  });

  it('plays the alert once for a new permission state, not in a loop', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"1"'),
      changed(viewOf(permission), '"2"'),
      changed(viewOf(permission), '"3"'),
    ]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.playAlert).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stays silent on the first load with an existing permission state', async () => {
    const { deps, stop } = setup([changed(viewOf(permission))]);
    await tick(0);
    expect(deps.playAlert).not.toHaveBeenCalled();
    stop();
  });

  it('shows the missing connection, keeps trying and stays silent after reconnect', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"1"'),
      { kind: 'error' },
      changed(viewOf(permission), '"2"'),
    ]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.onConnection).toHaveBeenLastCalledWith(false);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.poll).toHaveBeenLastCalledWith(null);
    expect(deps.onConnection).toHaveBeenLastCalledWith(true);
    expect(deps.onView).toHaveBeenLastCalledWith(viewOf(permission));
    expect(deps.playAlert).not.toHaveBeenCalled();
    stop();
  });

  it('keeps the 30 s window across a reconnect', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"1"'),
      changed(viewOf(permission), '"2"'),
      { kind: 'error' },
      changed(viewOf(working), '"3"'),
      changed(viewOf(permission), '"4"'),
    ]);
    for (let i = 0; i < 5; i++) await tick(i === 0 ? 0 : ACTIVE_INTERVAL_MS);
    expect(deps.playAlert).toHaveBeenCalledTimes(1);
    stop();
  });

  it('plays again after 30 seconds', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"1"'),
      changed(viewOf(permission), '"2"'),
      changed(viewOf(working), '"3"'),
      changed(viewOf(permission), '"4"'),
    ]);
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.playAlert).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 31_000);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.playAlert).toHaveBeenCalledTimes(2);
    stop();
  });

  it('survives a failing sound and stops polling after stop()', async () => {
    const { deps, stop } = setup([
      changed(viewOf(working), '"1"'),
      changed(viewOf(permission), '"2"'),
    ]);
    deps.playAlert.mockRejectedValue(new Error('no sound'));
    await tick(0);
    await tick(ACTIVE_INTERVAL_MS);
    expect(deps.playAlert).toHaveBeenCalledTimes(1);
    stop();
    const calls = deps.poll.mock.calls.length;
    await tick(10 * ACTIVE_INTERVAL_MS);
    expect(deps.poll).toHaveBeenCalledTimes(calls);
  });
});
