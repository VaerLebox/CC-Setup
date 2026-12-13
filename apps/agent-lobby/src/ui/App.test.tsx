import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { member } from '../fixtures.test-helper.js';
import type { LobbyView } from '../validate.js';
import { Header, Lobby } from './App.js';

const view = (active: LobbyView['active'], idle: string[] = []): LobbyView => ({ active, idle });
const html = (v: LobbyView | null, connected = true) =>
  renderToStaticMarkup(<Lobby view={v} connected={connected} />);

function findButton(node: ReactNode): ReactElement<{ onClick: () => void }> | null {
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return null;
  if (node.type === 'button') return node as ReactElement<{ onClick: () => void }>;
  const children = node.props.children;
  for (const child of Array.isArray(children) ? (children as ReactNode[]) : [children]) {
    const found = findButton(child);
    if (found !== null) return found;
  }
  return null;
}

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
    const out = html(view([], ['backend', 'moderator']));
    expect(out).toContain('class="idle"');
    expect(out).toContain('avatar idle-avatar');
    expect(out).toContain('title="backend"');
    expect(out).toContain('title="Moderator"');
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

  it('shows an empty hint and a loading state', () => {
    expect(html(view([]))).toContain('Niemand arbeitet gerade');
    expect(html(null)).toContain('Lade');
  });

  it('keeps many members in a scrollable list', () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      member({ key: `agent:${String(i)}`, agentName: `a${String(i)}`, instance: 1 }),
    );
    const out = html(view(many));
    expect(out.match(/<li/g)).toHaveLength(50);
    expect(out).toContain('class="active"');
  });
});

describe('Header', () => {
  it('has a drag region and a separate hide button that calls onHide', () => {
    const onHide = vi.fn();
    const header = Header({ onHide, onClose: () => undefined });
    const out = renderToStaticMarkup(header);
    expect(out).toContain('data-tauri-drag-region');
    expect(out).toContain('Verstecken');
    const button = findButton(header);
    expect(button).not.toBeNull();
    button?.props.onClick();
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it('has a labelled close button that calls onClose', () => {
    const onClose = vi.fn();
    const header = Header({ onHide: () => undefined, onClose });
    expect(renderToStaticMarkup(header)).toMatch(
      /<button[^>]*aria-label="Lobby schließen"[^>]*>×<\/button>/,
    );
    const buttons = allButtons(header);
    expect(buttons).toHaveLength(2);
    buttons[1]?.props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the button outside of the element with the drag region', () => {
    const out = renderToStaticMarkup(Header({ onHide: () => undefined, onClose: () => undefined }));
    expect(out).toMatch(/<span[^>]*data-tauri-drag-region[^>]*>[^<]*<\/span>/);
  });
});
