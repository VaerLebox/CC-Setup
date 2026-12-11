import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CheckBadge, Dashboard, StatusView, colorClass } from './App.js';
import { item, snapshot } from './fixtures.test-helper.js';

const agentOf = (overrides: { color?: string; name?: string } = {}) => ({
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
    expect(html).toContain('<h3 id="agent-0">frontend</h3>');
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

describe('look-alike URLs and odd data', () => {
  const urls = [
    'https://github.com.evil.tld/marc/cc-setup/issues/1',
    'https://github.com@evil.tld/marc/cc-setup/issues/1',
    'https://evil.tld/https://github.com/marc/cc-setup/issues/1',
    'http://github.com/marc/cc-setup/issues/1',
    'https://github.com/marc/cc-setup/issues/1?x=1',
    'https://github.com/marc/cc-setup/issues/1#frag',
    'https://github.com/marc/cc-setup/issues/2',
    'https://github.com/marc/cc-setup/pull/1',
    'data:text/html,<script>alert(1)</script>',
    '//evil.tld/marc/cc-setup/issues/1',
    '',
  ];

  it.each(urls)('renders no link for %j', (url) => {
    const html = renderToStaticMarkup(
      <Dashboard snapshot={snapshot({ unassigned: [item(1, { url })] })} />,
    );
    expect(html).not.toContain('<a');
    expect(html).not.toContain('href=');
    expect(html).toContain('Issue #1');
  });

  it('keeps the link for a PR with the correct pull URL', () => {
    const html = renderToStaticMarkup(
      <Dashboard snapshot={snapshot({ unassigned: [item(3, { kind: 'pr' })] })} />,
    );
    expect(html).toContain('href="https://github.com/marc/cc-setup/pull/3"');
  });

  it('escapes bidi characters as plain text and does not drop the label', () => {
    const title = '\u202Egpj.exe\u2066 <b>fett</b>';
    const html = renderToStaticMarkup(
      <Dashboard snapshot={snapshot({ unassigned: [item(1, { title })] })} />,
    );
    expect(html).toContain('Issue #1: ');
    expect(html).toContain('&lt;b&gt;fett&lt;/b&gt;');
    expect(html).not.toContain('<b>');
  });

  it('escapes hostile agent names, roles and error messages', () => {
    const html = view(
      snapshot({
        agents: [
          {
            agent: { name: '"><script>x</script>', description: '<i>rolle</i>' },
            issues: [],
            pullRequests: [],
          },
        ],
        errors: [{ source: 'github', message: '<script>boom</script>' }],
      }),
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<i>');
  });

  it('renders very long titles and thousands of entries', () => {
    const long = 'x'.repeat(100_000);
    const many = Array.from({ length: 2000 }, (_v, i) => item(i + 1, { title: long.slice(0, 50) }));
    const html = view(snapshot({ unassigned: [item(1, { title: long }), ...many.slice(1)] }));
    expect(html).toContain('Issue #2000');
    expect(html).toContain(long);
  });

  it('shows empty lists per agent with "Keine" and a zero count', () => {
    const html = view(
      snapshot({
        agents: [{ agent: { name: 'leer', description: 'nichts' }, issues: [], pullRequests: [] }],
      }),
    );
    expect(html).toContain('Offen: 0 (Issues: 0, PRs: 0)');
    expect(html.match(/<p class="empty">Keine<\/p>/g)).toHaveLength(2);
  });

  it('labels each card by its heading for screen readers', () => {
    const html = view(snapshot({ agents: [agentOf()] }));
    expect(html).toContain('aria-labelledby="agent-0"');
    expect(html).toContain('aria-labelledby="unassigned"');
    expect(html).toContain('<h1>');
  });

  it('hides the check symbol from screen readers but keeps the text', () => {
    const html = renderToStaticMarkup(<CheckBadge state="pending" />);
    expect(html).toContain('<span aria-hidden="true">…</span> Prüfungen laufen');
  });

  it('shows the source error block as a polite status and the loading state exclusively', () => {
    expect(view(null)).not.toContain('role="alert"');
    const html = view(snapshot({ errors: [{ source: 'agents', message: 'm' }] }));
    expect(html).toContain('Nicht alle Daten konnten geladen werden');
    expect(html).toContain('<div role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('builds ids from the index so duplicate or spaced names stay valid and unique', () => {
    const html = view(snapshot({ agents: [agentOf({ name: 'a b' }), agentOf({ name: 'a b' })] }));
    expect(html).toContain('id="agent-0"');
    expect(html).toContain('id="agent-1"');
    expect(html).not.toContain('a b"');
  });

  it('shows a hint when there are no agents at all', () => {
    expect(view(snapshot({ agents: [] }))).toContain('Keine Agenten gefunden.');
    expect(view(snapshot({ agents: [agentOf()] }))).not.toContain('Keine Agenten gefunden.');
  });

  it('uses no storage, inline handlers or raw HTML injection in the rendered output', () => {
    const html = view(snapshot({ agents: [agentOf()], unassigned: [item(9)] }));
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(html).not.toContain('dangerouslySetInnerHTML');
  });
});
