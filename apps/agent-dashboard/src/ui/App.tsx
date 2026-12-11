import { isGithubItemUrl, type DashboardSnapshot, type WorkItem } from '@cc-setup/shared';
import { useEffect, useState } from 'react';
import { fetchSnapshot, startPolling, type FetchResult } from './snapshot.js';

// Feste Zuordnung: Agentenfarben landen nie direkt in `style`, nur als CSS-Klasse aus dieser Liste.
const COLOR_CLASSES: Record<string, string> = {
  red: 'agent-red',
  blue: 'agent-blue',
  green: 'agent-green',
  yellow: 'agent-yellow',
  purple: 'agent-purple',
  orange: 'agent-orange',
  pink: 'agent-pink',
  cyan: 'agent-cyan',
};

export function colorClass(color: string | undefined): string {
  if (color === undefined || !Object.hasOwn(COLOR_CLASSES, color)) return 'agent-none';
  return COLOR_CLASSES[color] ?? 'agent-none';
}

const CHECK_LABELS = {
  success: { symbol: '✓', text: 'Prüfungen erfolgreich' },
  failure: { symbol: '✗', text: 'Prüfungen fehlgeschlagen' },
  pending: { symbol: '…', text: 'Prüfungen laufen' },
  none: { symbol: '–', text: 'Keine Prüfungen' },
} as const;

export function CheckBadge({ state }: { state: WorkItem['checks'] }) {
  const { symbol, text } = CHECK_LABELS[state];
  return (
    <span className={`check check-${state}`}>
      <span aria-hidden="true">{symbol}</span> {text}
    </span>
  );
}

function ItemRow({ item, repo }: { item: WorkItem; repo: string }) {
  const label = `${item.kind === 'pr' ? 'PR' : 'Issue'} #${String(item.number)}`;
  const text = `${label}: ${item.title}`;
  return (
    <li className="item">
      {isGithubItemUrl(item.url, repo, item.kind, item.number) ? (
        <a href={item.url} target="_blank" rel="noopener noreferrer">
          {text}
        </a>
      ) : (
        <span>{text}</span>
      )}
      {item.isDraft === true && <span className="draft">Entwurf</span>}
      {item.kind === 'pr' && <CheckBadge state={item.checks} />}
    </li>
  );
}

function ItemList({ title, items, repo }: { title: string; items: WorkItem[]; repo: string }) {
  return (
    <>
      <h4>
        {title} ({items.length})
      </h4>
      {items.length === 0 ? (
        <p className="empty">Keine</p>
      ) : (
        <ul>
          {items.map((item) => (
            <ItemRow key={`${item.kind}-${String(item.number)}`} item={item} repo={repo} />
          ))}
        </ul>
      )}
    </>
  );
}

export function Dashboard({ snapshot }: { snapshot: DashboardSnapshot }) {
  const unassigned = snapshot.unassigned;
  return (
    <>
      {snapshot.agents.map(({ agent, issues, pullRequests }) => (
        <section
          key={agent.name}
          className={`card ${colorClass(agent.color)}`}
          aria-labelledby={`agent-${agent.name}`}
        >
          <h3 id={`agent-${agent.name}`}>{agent.name}</h3>
          <p className="role">{agent.description}</p>
          <p>
            Offen: {issues.length + pullRequests.length} (Issues: {issues.length}, PRs:{' '}
            {pullRequests.length})
          </p>
          <ItemList title="Issues" items={issues} repo={snapshot.repo} />
          <ItemList title="Pull Requests" items={pullRequests} repo={snapshot.repo} />
        </section>
      ))}
      <section className="card agent-none" aria-labelledby="unassigned">
        <h3 id="unassigned">Ohne Agent</h3>
        {unassigned.length === 0 ? (
          <p className="empty">Keine nicht zuordenbaren Einträge.</p>
        ) : (
          <ul>
            {unassigned.map((item) => (
              <ItemRow
                key={`${item.kind}-${String(item.number)}`}
                item={item}
                repo={snapshot.repo}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function StatusView({
  snapshot,
  problem,
}: {
  snapshot: DashboardSnapshot | null;
  problem: string | null;
}) {
  return (
    <main>
      <h1>Agenten-Dashboard</h1>
      {problem !== null && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {snapshot === null ? (
        problem === null && <p>Lade Daten …</p>
      ) : (
        <>
          <p>
            Zuletzt aktualisiert:{' '}
            <time dateTime={snapshot.generatedAt}>
              {new Date(snapshot.generatedAt).toLocaleString('de-DE')}
            </time>
          </p>
          {snapshot.errors.length > 0 && (
            <div role="alert" className="problem">
              <p>Nicht alle Daten konnten geladen werden:</p>
              <ul>
                {snapshot.errors.map((error) => (
                  <li key={`${error.source}-${error.message}`}>
                    {error.source === 'github' ? 'GitHub' : 'Agenten'}: {error.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Dashboard snapshot={snapshot} />
        </>
      )}
    </main>
  );
}

export function App() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(
    () =>
      startPolling(
        () => fetchSnapshot(),
        (result: FetchResult) => {
          if (result.ok) {
            setSnapshot(result.snapshot);
            setProblem(null);
          } else {
            setProblem(result.message);
          }
        },
      ),
    [],
  );

  return <StatusView snapshot={snapshot} problem={problem} />;
}
