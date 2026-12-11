import { describe, expect, it } from 'vitest';
import { DEFAULT_PORT, parsePort } from './config.js';

describe('parsePort', () => {
  it('uses the default when DASHBOARD_PORT is unset', () => {
    expect(parsePort(undefined)).toBe(DEFAULT_PORT);
  });

  it('accepts ports from 1024 to 65535', () => {
    expect(parsePort('1024')).toBe(1024);
    expect(parsePort('65535')).toBe(65535);
  });

  it.each(['1023', '65536', '', 'abc', '80', '4317.5', '-1', '0x1000', ' 4317', '123456'])(
    'rejects %j',
    (value) => {
      expect(() => parsePort(value)).toThrow(/DASHBOARD_PORT/);
    },
  );
});
