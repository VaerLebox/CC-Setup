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

  it('shows the alert border on all sides without shifting rows', () => {
    const row = rule('.active li');
    const alert = rule('.active li.alert');
    // Rahmen liegt bei allen Zeilen im Layout (transparent), die Alarm-Zeile färbt ihn nur.
    expect(row).toContain('border: 2px solid transparent');
    expect(alert).toContain('border-color: #ff8a80');
    expect(alert).not.toMatch(/outline|border:|border-width|padding|margin/);
    // Scroll-Container lässt seitlich Platz, damit der Rahmen nicht abgeschnitten wird.
    expect(rem(rule('.active'), 'padding')).toBeGreaterThan(0);
    expect(rule('.active')).toMatch(/padding: [\d.]+rem [\d.]+rem/);
  });
});

describe('lobby height', () => {
  it('fills the window height so the idle list stays at the bottom', () => {
    const main = rule('main');
    // Ohne Flex-Elternelement (#root) wirkt flex: 1 nicht; die Höhe muss explizit gesetzt sein.
    expect(main).toContain('height: 100%');
    expect(main).toContain('box-sizing: border-box');
    expect(main).toContain('flex-direction: column');
    expect(rule('.active')).toContain('flex: 1');
  });
});

describe('mascot sizing', () => {
  it('centres the whole-pixel mascot at whole-pixel offsets', () => {
    const scale = 3;
    const width = 11 * scale;
    const height = 6 * scale;
    for (const selector of ['.avatar', '.idle .idle-avatar']) {
      const block = rule(selector);
      const inset = selector === '.avatar' ? 0 : 8; // Rand 3px + Padding 1px je Seite
      const w = rem(block, 'width') * 16 - inset;
      const h = rem(block, 'height') * 16 - inset;
      expect((w - width) % 2).toBe(0);
      expect((h - height) % 2).toBe(0);
    }
    expect(rule('.mascot')).not.toMatch(/%/);
  });

  it('overlays the window buttons top right without a column or divider', () => {
    const controls = rule('aside.controls');
    expect(controls).toContain('position: absolute');
    expect(controls).toMatch(/top: [\d.]+rem/);
    expect(controls).toMatch(/right: [\d.]+rem/);
    expect(controls).not.toMatch(/border|flex: none/);
    expect(rule('#root')).not.toContain('flex-direction: row');
    // Erste Zeile lässt rechts Platz für den Pfeil-Knopf.
    expect(rem(rule('.active li:first-child'), 'padding-right')).toBeGreaterThanOrEqual(2);
  });

  it('hides collapsed buttons with transform and opacity only', () => {
    const collapsed = rule('button.collapsible');
    expect(collapsed).toContain('opacity: 0');
    expect(collapsed).toContain('transform:');
    expect(collapsed).toContain('pointer-events: none');
    const expanded = rule('aside.expanded button.collapsible');
    expect(expanded).toContain('opacity: 1');
    expect(expanded).toContain('transform: none');
  });

  it('lets mouse events pass through the controls container except on visible buttons', () => {
    expect(rule('aside.controls')).toContain('pointer-events: none');
    expect(rule('button.round')).toContain('pointer-events: auto');
    // button.collapsible steht nach button.round bei gleicher Spezifität: eingeklappt bleibt inaktiv.
    expect(css.indexOf('\nbutton.collapsible {')).toBeGreaterThan(css.indexOf('\nbutton.round {'));
    expect(rule('button.collapsible')).toContain('pointer-events: none');
    expect(rule('aside.expanded button.collapsible')).toContain('pointer-events: auto');
  });

  it('lays the usage ring out in the footer row instead of fixing it over the content', () => {
    const usage = rule('.usage');
    expect(usage).not.toMatch(
      /position: fixed|position: absolute|bottom:|right:|top:|animation|transition/,
    );
    expect(usage).toContain('flex: none');
    const footer = rule('.lobby-footer');
    expect(footer).toContain('display: flex');
    expect(footer).toContain('align-items: center');
    expect(footer).toContain('border-top: 1px solid');
  });

  it('takes ring distance to divider, bottom, right edge and idle list from one variable', () => {
    expect(css).toMatch(/--ring-gap: [\d.]+rem;/);
    const footer = rule('.lobby-footer');
    expect(footer).toContain('padding: var(--ring-gap)');
    expect(footer).toContain('gap: var(--ring-gap)');
    expect(footer).not.toMatch(/padding: [\d.]+rem/);
    // Footer sits flush: its negative margin cancels the main padding (same variable),
    // and the margin-free top keeps the divider across the full window width.
    expect(rule('main')).toContain('padding: var(--edge)');
    expect(footer).toContain('margin: 0 calc(-1 * var(--edge)) calc(-1 * var(--edge))');
  });

  it('lets the idle list fill the free width and wrap before the ring', () => {
    const idle = rule('.idle');
    expect(idle).toContain('flex: 1');
    expect(idle).toContain('flex-wrap: wrap');
    expect(idle).not.toContain('border-top');
  });
});
