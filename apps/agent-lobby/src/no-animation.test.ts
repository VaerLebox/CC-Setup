import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = import.meta.dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(full) : [full];
  });
}

describe('idle load (D-4)', () => {
  const files = sources(srcDir).filter((f) => !/\.test(-helper)?\.tsx?$/.test(f));

  it('has no CSS animations or transitions', () => {
    const css = readFileSync(path.join(srcDir, 'ui', 'styles.css'), 'utf8');
    expect(css).not.toMatch(/animation|transition|@keyframes/i);
  });

  it('uses no requestAnimationFrame and no setInterval', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toContain('requestAnimationFrame');
      expect(text, file).not.toContain('setInterval');
    }
  });
});
