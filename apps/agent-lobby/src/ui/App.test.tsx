import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { member } from '../fixtures.test-helper.js';
import { contentKey } from '../display.js';
import type { LobbyView } from '../validate.js';
import pixels from '../mascot-pixels.json' with { type: 'json' };
import { Lobby, WindowControls, WindowControlsView } from './App.js';
import { Mascot, MASCOT_SCALE } from './Mascot.js';

const view = (active: LobbyView['active'], idle: string[] = []): LobbyView => ({ active, idle });
const html = (v: LobbyView | null, connected = true) =>
  renderToStaticMarkup(<Lobby view={v} connected={connected} />);

function allButtons(node: ReactNode): ReactElement<{ onClick: () => void }>[] {
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === 'button' ? [node as ReactElement<{ onClick: () => void }>] : [];
  const children = node.props.children;
  return [
    ...own,
    ...(Array.isArray(children) ? (children as ReactNode[]) : [children]).flatMap(allButtons),
  ];
}

describe('Lobby', () => {
  it('shows active members as rows with avatar, state dot and fixed activity text', () => {
    const out = html(
      view([
        member({ key: 'agent:1', agentName: 'frontend', state: 'working', activity: 'testing' }),
        member({
          key: 'agent:2',
          agentName: 'backend',
          state: 'permission',
          activity: 'needs-you',
        }),
      ]),
    );
    expect(out).toContain('frontend');
    expect(out).toContain('testet');
    expect(out).toContain('braucht dich');
    expect(out).toContain('dot-working');
    expect(out).toContain('dot-permission');
    expect(out).toContain('<svg');
    expect(out).toContain('fill="#2fb59a"');
    expect(out).toContain('Erlaubnis nötig');
  });

  it('shows idle members as gray avatars in a row below', () => {
    const out = html(view([], ['backend', 'reviewer']));
    expect(out).toContain('class="idle"');
    expect(out).toContain('avatar idle-avatar');
    expect(out).toContain('title="backend"');
    expect(out).toContain('title="reviewer"');
  });

  it('renders duplicate idle names without duplicate React keys', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const out = html(view([], ['backend', 'backend']));
    expect(out.match(/idle-avatar/g)).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('shows the badge only for waiting members and lists them first', () => {
    const out = html(
      view([
        member({ key: 'agent:1', agentName: 'frontend' }),
        member({
          key: 'agent:2',
          agentName: 'backend',
          state: 'question',
          activity: 'has-question',
        }),
      ]),
    );
    expect(out.match(/class="badge"/g)).toHaveLength(1);
    expect(out).toContain('aria-label="wartet auf dich"');
    expect(out.indexOf('backend')).toBeLessThan(out.indexOf('frontend'));
    expect(html(view([member()]))).not.toContain('badge');
    expect(html(view([]))).not.toContain('badge');
  });

  it('shows "wartet auf <agent>" without badge for waiting-for-agents', () => {
    const out = html(
      view([
        member({
          key: 'session:s1',
          role: 'moderator',
          agentName: 'moderator',
          state: 'paused',
          activity: 'waiting-for-agents',
          waitingFor: ['frontend', 'reviewer'],
        }),
      ]),
    );
    expect(out).toContain('wartet auf frontend, reviewer');
    expect(out).not.toContain('badge');
  });

  it('numbers duplicate agent types', () => {
    const out = html(
      view([
        member({ key: 'agent:1', agentName: 'n8n', instance: 1 }),
        member({ key: 'agent:2', agentName: 'n8n', instance: 2 }),
      ]),
    );
    expect(out).toContain('n8n 1');
    expect(out).toContain('n8n 2');
  });

  it('renders names only as text, never as HTML, style or link', () => {
    const out = html(view([member({ agentName: 'a<b>c' })], ['x"onload=1']));
    expect(out).not.toContain('<b>');
    expect(out).toContain('a&lt;b&gt;c');
    expect(out).not.toContain('style=');
    expect(out).not.toContain('href=');
    expect(out).not.toContain('<img');
  });

  it('shows "Verbindung zum Dienst fehlt" instead of stale data', () => {
    const out = html(view([member()]), false);
    expect(out).toContain('Verbindung zum Dienst fehlt');
    expect(out).not.toContain('frontend');
  });

  it('shows a loading state', () => {
    expect(html(null)).toContain('Lade');
  });

  it('puts the moderator first, even before waiting members', () => {
    const mod = (key: string) =>
      member({ key, role: 'moderator', agentName: 'moderator', instance: 1 });
    const out = html(
      view([
        member({ key: 'a', agentName: 'backend', state: 'question', activity: 'has-question' }),
        mod('m1'),
        mod('m2'),
      ]),
    );
    expect(out.indexOf('Moderator')).toBeLessThan(out.indexOf('backend'));
    expect(out.lastIndexOf('Moderator')).toBeLessThan(out.indexOf('backend'));
    expect(out).not.toContain('schläft');
  });

  it('never shows the moderator in the idle row', () => {
    const out = html(view([], ['backend', 'moderator']));
    expect(out).not.toContain('title="Moderator"');
    expect(out).toContain('title="backend"');
  });

  it('shows a sleeping moderator row without badge when no moderator session is active', () => {
    const out = html(view([member()]));
    expect(out).toContain('schläft…');
    expect(out.indexOf('Moderator')).toBeLessThan(out.indexOf('frontend'));
    expect(out).not.toContain('badge');
    expect(html(view([]))).toContain('schläft…');
  });

  it('marks free areas as drag regions', () => {
    const out = html(view([]));
    expect(out).toMatch(/<ul class="active"[^>]*data-tauri-drag-region/);
    expect(out).toMatch(/<ul class="idle"[^>]*data-tauri-drag-region/);
  });

  it('keeps many members in a scrollable list', () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      member({ key: `agent:${String(i)}`, agentName: `a${String(i)}`, instance: 1 }),
    );
    const out = html(view(many));
    expect(out.match(/<li/g)).toHaveLength(51);
    expect(out).toContain('class="active"');
  });
});

describe('WindowControls', () => {
  const noop = () => undefined;
  const view = (expanded: boolean, extra: Partial<Parameters<typeof WindowControlsView>[0]> = {}) =>
    WindowControlsView({
      expanded,
      onToggle: noop,
      onHide: noop,
      onClose: noop,
      ...extra,
    });

  it('starts collapsed with a down arrow toggle, aria-expanded and an accessible name', () => {
    const out = renderToStaticMarkup(<WindowControls onHide={noop} onClose={noop} />);
    expect(out).toMatch(
      /<button[^>]*aria-label="Fensterknöpfe zeigen\/ausblenden"[^>]*aria-expanded="false"[^>]*>/,
    );
    expect(out).toContain('data-arrow="down"');
    expect(out).not.toMatch(/<aside[^>]*data-tauri-drag-region/);
  });

  it('shows an up arrow and aria-expanded=true when expanded', () => {
    const out = renderToStaticMarkup(view(true));
    expect(out).toMatch(/aria-expanded="true"/);
    expect(out).toContain('data-arrow="up"');
    expect(out).toContain('class="controls expanded"');
  });

  it('keeps close and hide below the toggle as centred SVG buttons; inert while collapsed', () => {
    const open = renderToStaticMarkup(view(true));
    expect(open.indexOf('aria-expanded')).toBeLessThan(open.indexOf('Lobby schließen'));
    expect(open.indexOf('Lobby schließen')).toBeLessThan(open.indexOf('Lobby verstecken'));
    expect(open).toMatch(
      /<button[^>]*aria-label="Lobby schließen"[^>]*><svg[^>]*viewBox="0 0 12 12"[^>]*>.*<\/svg><\/button>/,
    );
    expect(open).toMatch(
      /<button[^>]*aria-label="Lobby verstecken"[^>]*><svg[^>]*viewBox="0 0 12 12"[^>]*>.*<\/svg><\/button>/,
    );
    expect(open).not.toMatch(/[×−]/);
    expect(open).not.toContain('inert');
    expect(renderToStaticMarkup(view(false))).toContain('inert');
  });

  it('calls toggle, close and hide handlers', () => {
    const onToggle = vi.fn();
    const onHide = vi.fn();
    const onClose = vi.fn();
    const buttons = allButtons(view(true, { onToggle, onHide, onClose }));
    expect(buttons).toHaveLength(3);
    buttons[0]?.props.onClick();
    expect(onToggle).toHaveBeenCalledTimes(1);
    buttons[1]?.props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onHide).not.toHaveBeenCalled();
    buttons[2]?.props.onClick();
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it('collapses on Escape only while expanded', () => {
    const onToggle = vi.fn();
    const keyDown = (expanded: boolean, key: string) => {
      const props = view(expanded, { onToggle }).props as {
        onKeyDown: (e: { key: string }) => void;
      };
      props.onKeyDown({ key });
    };
    keyDown(false, 'Escape');
    keyDown(true, 'Enter');
    expect(onToggle).not.toHaveBeenCalled();
    keyDown(true, 'Escape');
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('has no button inside a drag region', () => {
    const out = renderToStaticMarkup(view(true));
    expect(out).not.toContain('data-tauri-drag-region');
  });
});

describe('Mascot', () => {
  const mirror = (rects: number[][]) =>
    rects.map(([x, y, w, h]) => [pixels.width - (x ?? 0) - (w ?? 0), y, w, h].join()).sort();

  it('has mirror-symmetric pixel data', () => {
    const cells = [...pixels.body, ...pixels.eyes];
    for (const group of [pixels.body, pixels.eyes]) {
      const filled = (rects: number[][]) => {
        const set = new Set<string>();
        for (const [x = 0, y = 0, w = 0, h = 0] of rects)
          for (let i = x; i < x + w; i += 1)
            for (let j = y; j < y + h; j += 1) set.add(`${String(i)},${String(j)}`);
        return set;
      };
      const mirrored = new Set(
        [...filled(group)].map((c) => {
          const [x = 0, y = 0] = c.split(',').map(Number);
          return `${String(pixels.width - 1 - x)},${String(y)}`;
        }),
      );
      expect(mirrored).toEqual(filled(group));
    }
    expect(mirror(cells)).toHaveLength(cells.length);
  });

  it('renders with an integer scale and crisp edges', () => {
    const out = renderToStaticMarkup(<Mascot name="a" />);
    expect(Number.isInteger(MASCOT_SCALE)).toBe(true);
    expect(out).toContain(`width="${String(pixels.width * MASCOT_SCALE)}"`);
    expect(out).toContain(`height="${String(pixels.height * MASCOT_SCALE)}"`);
    expect(out).toContain('shape-rendering="crispEdges"');
  });
});

describe('usage corner (ADR 0010)', () => {
  const usage = { fiveHourPercent: 23, resetsAt: '2026-12-12T12:30:00.000Z' };
  const time = new Date(usage.resetsAt).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });

  it('shows a progress ring with only the percent, title and aria-label including the local reset time', () => {
    const out = html({ ...view([]), usage });
    expect(out).toContain('class="usage"');
    expect(out).toContain('>23 %<');
    expect(out).not.toContain('5h');
    expect(out).toContain('<svg');
    expect(out).toContain('stroke-dasharray="23 100"');
    expect(out).toContain(`title="5-Stunden-Nutzung 23 %, zurückgesetzt um ${time}"`);
    expect(out).toContain(`aria-label="5-Stunden-Nutzung 23 %, zurückgesetzt um ${time}"`);
    expect(time).toMatch(/^\d{2}:\d{2}$/);
  });

  it('places the ring after the idle list inside the same footer', () => {
    const out = html({ ...view([], ['reviewer']), usage });
    expect(out).toMatch(
      /<div class="lobby-footer"><ul class="idle"[\s\S]*<\/ul><span class="usage"/,
    );
  });

  it('keeps the idle list alone in the footer without usage', () => {
    const out = html(view([], ['reviewer']));
    expect(out).toMatch(/<div class="lobby-footer"><ul class="idle"[\s\S]*<\/ul><\/div>/);
  });

  it('renders nothing without usage', () => {
    expect(html(view([]))).not.toContain('usage');
  });

  it('is part of the content key so a changed value re-renders', () => {
    expect(contentKey({ ...view([]), usage })).not.toBe(contentKey(view([])));
  });
});
