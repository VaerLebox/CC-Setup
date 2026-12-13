import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(import.meta.dirname, 'ui', 'styles.css'), 'utf8');

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`rule not found: ${selector}`);
  return match[1];
}

function rem(block: string, property: string): number {
  const match = new RegExp(`${property}: (-?[\\d.]+)rem`).exec(block);
  if (!match?.[1]) throw new Error(`property not found: ${property}`);
  return Number(match[1]);
}

describe('lobby layout', () => {
  it('overlaps idle avatars', () => {
    expect(rem(rule('.idle li + li'), 'margin-left')).toBeLessThan(0);
    expect(rule('.idle')).not.toMatch(/gap:/);
  });

  it('keeps the badge no larger than the activity dot', () => {
    const badge = rule('.badge');
    const dot = rule('.dot');
    expect(rem(badge, 'height')).toBeLessThanOrEqual(rem(dot, 'height'));
    expect(rem(badge, 'min-width')).toBeLessThanOrEqual(rem(dot, 'width'));
  });
});
