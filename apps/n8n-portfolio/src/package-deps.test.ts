import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// N-E5: keine Drittanbieter-Laufzeitabhängigkeiten; interne Workspace-Pakete sind erlaubt.
describe('package.json dependencies (N-E5)', () => {
  it('contains only workspace: entries', () => {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(raw) as { dependencies?: Record<string, string> };
    const offenders = Object.entries(pkg.dependencies ?? {}).filter(
      ([, version]) => !version.startsWith('workspace:'),
    );
    expect(offenders).toEqual([]);
  });
});
