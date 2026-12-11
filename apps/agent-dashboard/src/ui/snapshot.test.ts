import { afterEach, describe, expect, it, vi } from 'vitest';
import { item, snapshot } from './fixtures.test-helper.js';
import {
  MESSAGE_INVALID,
  MESSAGE_UNREACHABLE,
  fetchSnapshot,
  isDashboardSnapshot,
  startPolling,
  type FetchResult,
} from './snapshot.js';

const agent = { name: 'frontend', description: 'Rolle' };
const full = snapshot({
  agents: [
    {
      agent,
      issues: [item(1)],
      pullRequests: [item(2, { kind: 'pr', isDraft: true, checks: 'success' })],
    },
  ],
  unassigned: [item(3)],
  errors: [{ source: 'github', message: 'x' }],
});

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: () => Promise.resolve(body) } as unknown as Response;
}

describe('isDashboardSnapshot', () => {
  it('accepts a valid snapshot, also an empty one', () => {
    expect(isDashboardSnapshot(full)).toBe(true);
    expect(isDashboardSnapshot(snapshot())).toBe(true);
  });

  it.each([
    ['null', null],
    ['array', []],
    ['wrong version', { ...full, version: 2 }],
    ['bad date', { ...full, generatedAt: 'gestern' }],
    ['repo missing', { ...full, repo: 1 }],
    ['agents not array', { ...full, agents: {} }],
    ['agent without name', { ...full, agents: [{ agent: {}, issues: [], pullRequests: [] }] }],
    ['agent entry not object', { ...full, agents: [null] }],
    ['bad item kind', { ...full, unassigned: [{ ...item(1), kind: 'x' }] }],
    ['bad checks', { ...full, unassigned: [{ ...item(1), checks: 'green' }] }],
    ['bad draft', { ...full, unassigned: [{ ...item(1), isDraft: 'ja' }] }],
    ['fractional number', { ...full, unassigned: [item(1.5)] }],
    ['errors not objects', { ...full, errors: ['x'] }],
    [
      'bad color',
      { ...full, agents: [{ agent: { ...agent, color: 1 }, issues: [], pullRequests: [] }] },
    ],
  ])('rejects %s', (_name, value) => {
    expect(isDashboardSnapshot(value)).toBe(false);
  });
});

describe('fetchSnapshot', () => {
  it('uses a relative GET request without caching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(full));
    const result = await fetchSnapshot(fetchMock);
    expect(result).toEqual({ ok: true, snapshot: full });
    expect(fetchMock).toHaveBeenCalledWith('/api/snapshot', { method: 'GET', cache: 'no-store' });
  });

  it('reports an unreachable service on network error and HTTP error', async () => {
    const failing = vi.fn().mockRejectedValue(new TypeError('offline'));
    expect(await fetchSnapshot(failing)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
    const http500 = vi.fn().mockResolvedValue(jsonResponse({}, false));
    expect(await fetchSnapshot(http500)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
  });

  it('reports an invalid format', async () => {
    const wrong = vi.fn().mockResolvedValue(jsonResponse({ version: 99 }));
    expect(await fetchSnapshot(wrong)).toEqual({ ok: false, message: MESSAGE_INVALID });
  });
});

describe('startPolling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads at once and then every interval until stopped', async () => {
    vi.useFakeTimers();
    const result: FetchResult = { ok: true, snapshot: full };
    const load = vi.fn().mockResolvedValue(result);
    const onResult = vi.fn();
    const stop = startPolling(load, onResult, 30_000);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(onResult).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('polls every 30 seconds by default', async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockResolvedValue({ ok: false, message: 'x' });
    const stop = startPolling(load, vi.fn());
    await vi.advanceTimersByTimeAsync(29_999);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(2);
    stop();
  });

  it('ignores a response that arrives after stopping', async () => {
    let resolveLoad: (value: FetchResult) => void = () => undefined;
    const load = vi.fn().mockReturnValue(new Promise<FetchResult>((r) => (resolveLoad = r)));
    const onResult = vi.fn();
    const stop = startPolling(load, onResult);
    stop();
    resolveLoad({ ok: false, message: 'x' });
    await Promise.resolve();
    expect(onResult).not.toHaveBeenCalled();
  });
});
