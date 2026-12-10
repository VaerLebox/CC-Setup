import { describe, expect, it } from 'vitest';
import { scanText } from './scan.js';

// Invented IDs of 15-31 chars: below the 32-char entropy threshold, so only the
// path pattern can flag them.
const ID = 'Demo_Id-abc123XYZ';

describe('scanText: scheme-less Google resource paths', () => {
  it.each([
    `docs.google.com/spreadsheets/${ID}`,
    `docs.google.com/spreadsheets/d/${ID}/edit`,
    `docs.google.com/document/d/${ID}`,
    `drive.google.com/file/d/${ID}/view`,
    `docs.google.com/presentation/d/${ID}/edit`,
    `docs.google.com/forms/d/${ID}/edit`,
    `/files/${ID}`,
    `/folders/${ID}`,
  ])('flags %#', (text) => {
    const findings = scanText(`see ${text}`);
    expect(findings.some((f) => f.kind === 'secret-pattern')).toBe(true);
  });

  it('does not flag short path segments', () => {
    expect(scanText('docs.google.com/forms/d/short')).toEqual([]);
  });
});
