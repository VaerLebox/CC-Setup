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
    ['errors not array', { ...full, errors: 'x' }],
    ['version missing', { ...full, version: undefined }],
    ['version as string', { ...full, version: '1' }],
    ['generatedAt missing', { ...full, generatedAt: undefined }],
    ['unassigned missing', { ...full, unassigned: undefined }],
    ['item without title', { ...full, unassigned: [{ ...item(1), title: undefined }] }],
    ['item without url', { ...full, unassigned: [{ ...item(1), url: undefined }] }],
    ['item number as string', { ...full, unassigned: [{ ...item(1), number: '1' }] }],
    ['item checks missing', { ...full, unassigned: [{ ...item(1), checks: undefined }] }],
    ['item checks unknown status', { ...full, unassigned: [{ ...item(1), checks: 'queued' }] }],
    ['item is null', { ...full, unassigned: [null] }],
    ['issues not array', { ...full, agents: [{ agent, issues: 'x', pullRequests: [] }] }],
    ['pullRequests missing', { ...full, agents: [{ agent, issues: [] }] }],
    ['one bad item among many', { ...full, unassigned: [item(1), item(2), { kind: 'issue' }] }],
    [
      'agent description missing',
      { ...full, agents: [{ agent: { name: 'a' }, issues: [], pullRequests: [] }] },
    ],
    [
      'bad color',
      { ...full, agents: [{ agent: { ...agent, color: 1 }, issues: [], pullRequests: [] }] },
    ],
  ])('rejects %s', (_name, value) => {
    expect(isDashboardSnapshot(value)).toBe(false);
  });
});

describe('isDashboardSnapshot with odd but valid data', () => {
  it('accepts very long titles, bidi characters and large lists', () => {
    const many = Array.from({ length: 5000 }, (_v, i) =>
      item(i + 1, { title: `\u202Etitel${'x'.repeat(10_000)}\u2066` }),
    );
    expect(isDashboardSnapshot(snapshot({ unassigned: many }))).toBe(true);
  });

  it('ignores unknown extra fields such as activity', () => {
    expect(isDashboardSnapshot({ ...full, activity: [{ x: 1 }] })).toBe(true);
  });
});

describe('fetchSnapshot', () => {
  it('uses a relative GET request without caching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(full));
    const result = await fetchSnapshot(fetchMock);
    expect(result).toEqual({ ok: true, snapshot: full });
    expect(fetchMock).toHaveBeenCalledWith('/api/snapshot', {
      method: 'GET',
      cache: 'no-store',
      signal: expect.any(AbortSignal) as AbortSignal,
    });
  });

  it('reports an unreachable service on network error and HTTP error', async () => {
    const failing = vi.fn().mockRejectedValue(new TypeError('offline'));
    expect(await fetchSnapshot(failing)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
    const http500 = vi.fn().mockResolvedValue(jsonResponse({}, false));
    expect(await fetchSnapshot(http500)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
  });

  it('reports an unreachable service on a timeout or abort error', async () => {
    const aborted = vi.fn().mockRejectedValue(new DOMException('timeout', 'AbortError'));
    expect(await fetchSnapshot(aborted)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
  });

  it('gives up on a hung server after the timeout and reports it unreachable', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    const hung = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('timeout', 'TimeoutError'));
          });
          if (init?.signal?.aborted === true) reject(new DOMException('timeout', 'TimeoutError'));
        }),
    );
    expect(await fetchSnapshot(hung as typeof fetch)).toEqual({
      ok: false,
      message: MESSAGE_UNREACHABLE,
    });
    expect(spy).toHaveBeenCalledWith(10_000);
    spy.mockRestore();
  });

  it('reports an unreachable service for non-200 answers without reading the body', async () => {
    const json = vi.fn();
    const notFound = vi.fn().mockResolvedValue({ ok: false, status: 404, json });
    expect(await fetchSnapshot(notFound)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
    expect(json).not.toHaveBeenCalled();
  });

  it('reports an unreachable service when the body is not valid JSON', async () => {
    const broken = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.reject(new SyntaxError('Unexpected token')),
    });
    expect(await fetchSnapshot(broken)).toEqual({ ok: false, message: MESSAGE_UNREACHABLE });
  });

  it.each([null, 'text', 42, []])('reports an invalid format for JSON body %j', async (body) => {
    const odd = vi.fn().mockResolvedValue(jsonResponse(body));
    expect(await fetchSnapshot(odd)).toEqual({ ok: false, message: MESSAGE_INVALID });
  });

  it('reports an invalid format for a wrong version', async () => {
    const wrong = vi.fn().mockResolvedValue(jsonResponse({ ...full, version: 2 }));
    expect(await fetchSnapshot(wrong)).toEqual({ ok: false, message: MESSAGE_INVALID });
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

  it('keeps polling after a failed result and reports it', async () => {
    vi.useFakeTimers();
    const failure: FetchResult = { ok: false, message: 'offline' };
    const load = vi.fn().mockResolvedValue(failure);
    const onResult = vi.fn();
    const stop = startPolling(load, onResult, 1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(load).toHaveBeenCalledTimes(3);
    expect(onResult).toHaveBeenLastCalledWith(failure);
    stop();
  });

  it('does not leave timers behind after stopping', () => {
    vi.useFakeTimers();
    const stop = startPolling(vi.fn().mockResolvedValue({ ok: false, message: 'x' }), vi.fn());
    stop();
    expect(vi.getTimerCount()).toBe(0);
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

  it('skips ticks while a request is in flight and never delivers out of order', async () => {
    vi.useFakeTimers();
    const resolvers: ((r: FetchResult) => void)[] = [];
    const load = vi.fn(() => new Promise<FetchResult>((r) => resolvers.push(r)));
    const onResult = vi.fn();
    const stop = startPolling(load, onResult, 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(load).toHaveBeenCalledTimes(1);
    resolvers[0]?.({ ok: false, message: 'first' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(load).toHaveBeenCalledTimes(2);
    resolvers[1]?.({ ok: false, message: 'second' });
    await vi.advanceTimersByTimeAsync(0);
    expect(onResult.mock.calls.map((c) => (c[0] as { message: string }).message)).toEqual([
      'first',
      'second',
    ]);
    stop();
  });

  it('turns a rejected load into an unreachable result without unhandled rejection', async () => {
    vi.useFakeTimers();
    const onResult = vi.fn();
    const stop = startPolling(vi.fn().mockRejectedValue(new Error('boom')), onResult, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(onResult).toHaveBeenCalledWith({ ok: false, message: MESSAGE_UNREACHABLE });
    expect(onResult.mock.calls.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});
