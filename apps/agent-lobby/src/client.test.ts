import { describe, expect, it, vi } from 'vitest';
import { pollLobby } from './client.js';
import { snapshot } from './fixtures.test-helper.js';

const modified = (body: string, etag: string | null = '"abc"') => ({
  status: 'modified',
  etag,
  body,
});

describe('pollLobby (ETag handled by the Rust client)', () => {
  it('passes the stored ETag to fetch_lobby', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'notModified' });
    await pollLobby(invoke, '"old"');
    expect(invoke).toHaveBeenCalledWith('fetch_lobby', { etag: '"old"' });
  });

  it('sends null without a stored ETag', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'notModified' });
    await pollLobby(invoke, null);
    expect(invoke).toHaveBeenCalledWith('fetch_lobby', { etag: null });
  });

  it('returns unchanged on 304 without parsing anything', async () => {
    const invoke = vi.fn().mockResolvedValue({ status: 'notModified', body: 'not json' });
    expect(await pollLobby(invoke, '"old"')).toEqual({ kind: 'unchanged' });
  });

  it('returns the validated view and the new ETag on 200', async () => {
    const invoke = vi.fn().mockResolvedValue(modified(JSON.stringify(snapshot())));
    const result = await pollLobby(invoke, null);
    expect(result).toMatchObject({ kind: 'changed', etag: '"abc"' });
  });

  it('drops an ETag with unexpected characters', async () => {
    const invoke = vi.fn().mockResolvedValue(modified(JSON.stringify(snapshot()), '"a\r\nb"'));
    expect(await pollLobby(invoke, null)).toMatchObject({ kind: 'changed', etag: null });
  });

  it('treats an invalid body as an error', async () => {
    const invoke = vi.fn().mockResolvedValue(modified('{"version":9}'));
    expect(await pollLobby(invoke, null)).toEqual({ kind: 'error' });
  });

  it('treats a rejected call and unexpected shapes as an error', async () => {
    expect(await pollLobby(vi.fn().mockRejectedValue(new Error('down')), null)).toEqual({
      kind: 'error',
    });
    for (const odd of [null, 'x', { status: 'other' }, { status: 'modified', body: 5 }]) {
      expect(await pollLobby(vi.fn().mockResolvedValue(odd), null)).toEqual({ kind: 'error' });
    }
  });
});
