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

  // Einzige Ausnahme (ADR 0007, #220): Ein-/Ausklappen der Fensterknöpfe.
  it('has no CSS animations or keyframes and only the controls transition', () => {
    const css = readFileSync(path.join(srcDir, 'ui', 'styles.css'), 'utf8').replace(
      /\/\*[^*]*\*\//g,
      '',
    );
    expect(css).not.toMatch(/animation|@keyframes/i);
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) =>
      /transition/i.test(m[2] ?? ''),
    );
    expect(blocks.map((m) => (m[1] ?? '').trim())).toEqual([
      'button.collapsible',
      'button.collapsible',
    ]);
    const [active, reduced] = blocks.map((m) => m[2] ?? '');
    expect(active).toMatch(/transition:\s*transform 180ms ease-out,\s*opacity 180ms ease-out;/);
    expect(reduced).toMatch(/transition: none;/);
  });

  it('switches the transition off for prefers-reduced-motion', () => {
    const css = readFileSync(path.join(srcDir, 'ui', 'styles.css'), 'utf8');
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*button\.collapsible \{\s*transition: none;/,
    );
  });

  it('uses no requestAnimationFrame and no setInterval', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toContain('requestAnimationFrame');
      expect(text, file).not.toContain('setInterval');
    }
  });
});
