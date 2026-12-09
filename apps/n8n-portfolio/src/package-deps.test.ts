import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// N-E5: keine Drittanbieter-Laufzeitabhängigkeiten; interne Workspace-Pakete sind erlaubt.
describe('package.json dependencies (N-E5)', () => {
  it('contains only @cc-setup workspace packages in all runtime dependency fields', () => {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(raw) as Record<string, Record<string, string> | undefined>;
    const fields = ['dependencies', 'optionalDependencies', 'peerDependencies'];
    const offenders = fields.flatMap((field) =>
      Object.entries(pkg[field] ?? {}).filter(
        ([name, version]) => !version.startsWith('workspace:') || !name.startsWith('@cc-setup/'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
