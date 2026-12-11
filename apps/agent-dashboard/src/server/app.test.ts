import net from 'node:net';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { launch, stopOnSignals } from './app.js';

// Freien Port vom Betriebssystem holen statt eines festen Ports (parsePort erlaubt kein 0).
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

function io() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) };
}

describe('launch', () => {
  it('(S-3) exits with code 1 and a clear message when the port is taken', async () => {
    const port = String(await freePort());
    const first = io();
    const a = await launch({ DASHBOARD_PORT: port }, first.log, first.error, os.tmpdir());
    expect(a.exitCode).toBe(0);
    const second = io();
    const b = await launch({ DASHBOARD_PORT: port }, second.log, second.error, os.tmpdir());
    await a.dashboard?.close();
    expect(b.exitCode).toBe(1);
    expect(b.dashboard).toBeUndefined();
    expect(second.errors).toEqual([`Port ${port} is already in use`]);
    expect(second.logs).toEqual([]);
  });

  it('exits with code 1 for an invalid DASHBOARD_PORT', async () => {
    const out = io();
    const result = await launch({ DASHBOARD_PORT: '80' }, out.log, out.error, os.tmpdir());
    expect(result.exitCode).toBe(1);
    expect(out.errors[0]).toMatch(/DASHBOARD_PORT/);
  });

  it('serves the snapshot from the injected data source on GET /api/snapshot', async () => {
    const out = io();
    const snapshot = {
      version: 1 as const,
      generatedAt: '2026-01-01T00:00:00.000Z',
      repo: 'o/r',
      agents: [],
      unassigned: [],
      errors: [],
    };
    const result = await launch(
      { DASHBOARD_PORT: String(await freePort()) },
      out.log,
      out.error,
      os.tmpdir(),
      () => Promise.resolve(snapshot),
    );
    const port = result.dashboard?.port ?? 0;
    const body: unknown = await (
      await fetch(`http://127.0.0.1:${String(port)}/api/snapshot`)
    ).json();
    await result.dashboard?.close();
    expect(body).toEqual(snapshot);
  });

  it('stops the dashboard on SIGINT and SIGTERM', async () => {
    const handlers: Record<string, () => void> = {};
    const exits: number[] = [];
    let closed = 0;
    const dashboard = {
      port: 1,
      close: () => {
        closed++;
        return Promise.resolve();
      },
    };
    stopOnSignals(dashboard, {
      once: ((event: string, handler: () => void) => {
        handlers[event] = handler;
        return process;
      }) as NodeJS.Process['once'],
      exit: ((code: number) => void exits.push(code)) as NodeJS.Process['exit'],
    });
    handlers['SIGTERM']?.();
    await new Promise((resolve) => setImmediate(resolve));
    expect(Object.keys(handlers).sort()).toEqual(['SIGINT', 'SIGTERM']);
    expect([closed, exits]).toEqual([1, [0]]);
  });
});
