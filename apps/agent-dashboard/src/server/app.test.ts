import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { launch, placeholderSnapshot, stopOnSignals } from './app.js';

function io() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) };
}

describe('launch', () => {
  it('(S-3) exits with code 1 and a clear message when the port is taken', async () => {
    const first = io();
    const a = await launch({ DASHBOARD_PORT: '45871' }, first.log, first.error, os.tmpdir());
    if (a.exitCode === 1) return; // Port fremd belegt: nichts zu prüfen
    const second = io();
    const b = await launch({ DASHBOARD_PORT: '45871' }, second.log, second.error, os.tmpdir());
    await a.dashboard?.close();
    expect(b.exitCode).toBe(1);
    expect(second.errors).toEqual(['Port 45871 is already in use']);
  });

  it('exits with code 1 for an invalid DASHBOARD_PORT', async () => {
    const out = io();
    const result = await launch({ DASHBOARD_PORT: '80' }, out.log, out.error, os.tmpdir());
    expect(result.exitCode).toBe(1);
    expect(out.errors[0]).toMatch(/DASHBOARD_PORT/);
  });

  it('serves a placeholder snapshot until the real source exists', async () => {
    expect((await placeholderSnapshot()).version).toBe(1);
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
