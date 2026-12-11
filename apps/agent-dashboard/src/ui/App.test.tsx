import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckBadge, Dashboard, StatusView, colorClass } from './App.js';
import { item, snapshot } from './fixtures.test-helper.js';

const agentOf = (overrides: { color?: string } = {}) => ({
  agent: { name: 'frontend', description: 'Baut die Oberfläche', ...overrides },
  issues: [item(1, { title: 'Ein Issue' })],
  pullRequests: [
    item(2, { kind: 'pr', title: 'Ein PR', isDraft: true, checks: 'failure' }),
    item(4, { kind: 'pr', title: 'Fertig', checks: 'success' }),
  ],
});

function view(snap: ReturnType<typeof snapshot> | null, problem: string | null = null): string {
  return renderToStaticMarkup(<StatusView snapshot={snap} problem={problem} />);
}

describe('agent cards', () => {
  const html = view(snapshot({ agents: [agentOf({ color: 'blue' })] }));

  it('shows name, role, counts, items with links and draft marker', () => {
    expect(html).toContain('<h3 id="agent-frontend">frontend</h3>');
    expect(html).toContain('Baut die Oberfläche');
    expect(html).toContain('Offen: 3 (Issues: 1, PRs: 2)');
    expect(html).toContain('href="https://github.com/marc/cc-setup/issues/1"');
    expect(html).toContain('PR #2: Ein PR');
    expect(html).toContain('Entwurf');
    expect(html.match(/Entwurf/g)).toHaveLength(1);
  });

  it('uses a fixed CSS class for the agent color and never a style attribute', () => {
    expect(html).toContain('agent-blue');
    expect(html).not.toContain('style=');
    expect(colorClass('expression(alert(1))')).toBe('agent-none');
    expect(colorClass('constructor')).toBe('agent-none');
    expect(colorClass(undefined)).toBe('agent-none');
  });

  it('marks check states with text, not only color, and only for PRs', () => {
    expect(html).toContain('Prüfungen fehlgeschlagen');
    expect(html).toContain('Prüfungen erfolgreich');
    expect(html.match(/class="check /g)).toHaveLength(2);
  });
});

describe('CheckBadge', () => {
  it.each([
    ['success', 'Prüfungen erfolgreich'],
    ['failure', 'Prüfungen fehlgeschlagen'],
    ['pending', 'Prüfungen laufen'],
    ['none', 'Keine Prüfungen'],
  ] as const)('%s has the label "%s"', (state, label) => {
    const html = renderToStaticMarkup(<CheckBadge state={state} />);
    expect(html).toContain(label);
    expect(html).toContain(`check-${state}`);
  });
});

describe('unassigned section', () => {
  it('lists unassigned items', () => {
    const html = view(snapshot({ unassigned: [item(9, { title: 'Waise' })] }));
    expect(html).toContain('Ohne Agent');
    expect(html).toContain('Issue #9: Waise');
  });

  it('is shown with a hint when empty', () => {
    expect(view(snapshot())).toContain('Keine nicht zuordenbaren Einträge.');
  });
});

describe('untrusted text', () => {
  it('renders a malicious title as escaped text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const html = renderToStaticMarkup(
      <Dashboard snapshot={snapshot({ unassigned: [item(5, { title: evil })] })} />,
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('renders no link for a javascript: URL or a foreign repo', () => {
    const html = renderToStaticMarkup(
      <Dashboard
        snapshot={snapshot({
          unassigned: [
            item(6, { url: 'javascript:alert(1)' }),
            item(7, { url: 'https://github.com/other/repo/issues/7' }),
          ],
        })}
      />,
    );
    expect(html).not.toContain('<a');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Issue #6');
  });

  it('opens valid links in a new tab with rel noopener noreferrer', () => {
    const html = view(snapshot({ unassigned: [item(8)] }));
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
  });
});

describe('status messages', () => {
  it('shows loading before the first answer', () => {
    expect(view(null)).toContain('Lade Daten');
  });

  it('shows the last update time', () => {
    const html = view(snapshot());
    expect(html).toContain('Zuletzt aktualisiert:');
    expect(html).toContain('dateTime="2026-12-10T12:00:00Z"');
  });

  it('shows a problem without a snapshot (service unreachable)', () => {
    const html = view(null, 'Dienst nicht erreichbar');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Dienst nicht erreichbar');
    expect(html).not.toContain('Lade Daten');
  });

  it('keeps the old data next to a problem', () => {
    const html = view(snapshot({ unassigned: [item(8)] }), 'Dienst nicht erreichbar');
    expect(html).toContain('Dienst nicht erreichbar');
    expect(html).toContain('Issue #8');
  });

  it('lists source errors from the snapshot', () => {
    const html = view(
      snapshot({
        errors: [
          { source: 'github', message: 'gh nicht angemeldet' },
          { source: 'agents', message: 'Ordner fehlt' },
        ],
      }),
    );
    expect(html).toContain('GitHub: gh nicht angemeldet');
    expect(html).toContain('Agenten: Ordner fehlt');
  });

  it('shows many entries and an empty snapshot without errors', () => {
    const many = Array.from({ length: 200 }, (_v, i) => item(i + 1));
    expect(view(snapshot({ unassigned: many }))).toContain('Issue #200');
    expect(view(snapshot())).not.toContain('Nicht alle Daten');
  });

  it('has no form controls', () => {
    const html = view(snapshot({ agents: [agentOf()] }));
    expect(html).not.toMatch(/<(button|form|input|select|textarea)/);
  });
});
