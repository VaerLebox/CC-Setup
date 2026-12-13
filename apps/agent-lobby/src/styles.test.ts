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
    const avatar = rule('.idle .idle-avatar');
    expect(rem(avatar, 'margin-right')).toBeLessThan(0);
    expect(rule('.idle')).not.toMatch(/gap:/);
    // Erste Figur einer umgebrochenen Zeile darf nicht nach links rutschen.
    expect(css).not.toMatch(/\.idle li \+ li/);
    expect(avatar).not.toMatch(/margin-left/);
  });

  it('clips idle avatars to a round container in the lobby background colour', () => {
    const avatar = rule('.idle .idle-avatar');
    const background = '#1e1e24';
    expect(rule(':root')).toContain(`background: ${background}`);
    expect(avatar).toContain('border-radius: 50%');
    expect(avatar).toContain('overflow: hidden');
    // Innenmaß (Kreis minus Rand und Padding) bleibt ca. so groß wie die alte Figur (2rem).
    expect(rem(avatar, 'width') * 16 - 6 - 2).toBeGreaterThanOrEqual(30);
    expect(avatar).toContain(`background: ${background}`);
    expect(avatar).toContain(`border: 3px solid ${background}`);
  });

  it('keeps the badge no larger than the activity dot', () => {
    const badge = rule('.badge');
    const dot = rule('.dot');
    expect(rem(badge, 'height')).toBeLessThanOrEqual(rem(dot, 'height'));
    expect(rem(badge, 'min-width')).toBeLessThanOrEqual(rem(dot, 'width'));
  });
});
