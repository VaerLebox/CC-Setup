import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

// Synthetic, ID-shaped value; not a real resource.
const ID = '1aBcD3fGhIjKlMnOpQrStUvWxYz0123456789';

describe('scanText: scheme-less Google resource paths', () => {
  it.each([
    `docs.google.com/spreadsheets/d/${ID}/edit`,
    `docs.google.com/document/d/${ID}`,
    `drive.google.com/file/d/${ID}/view`,
    `docs.google.com/presentation/d/${ID}/edit`,
    `docs.google.com/forms/d/${ID}/edit`,
    `/files/${ID}`,
    `/folders/${ID}`,
  ])('flags %#', (text) => {
    expect(scanText(`see ${text}`).length).toBeGreaterThan(0);
  });

  it('does not flag short path segments', () => {
    expect(scanText('docs.google.com/forms/d/short')).toEqual([]);
  });
});
