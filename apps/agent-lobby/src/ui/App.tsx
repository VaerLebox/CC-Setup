import { useEffect, useState } from 'react';
import { pollLobby } from '../client.js';
import { startLobbyController } from '../controller.js';
import {
  activityText,
  STATE_CLASS,
  STATE_TEXT,
  idleLabel,
  isModerator,
  memberLabels,
  sortByAttention,
  usageDisplay,
  ringFill,
  waitsForUser,
} from '../display.js';
import { Mascot } from './Mascot.js';
import { callBackend, closeWindow, hideWindow, playAlert } from '../tauri.js';
import type { LobbyView } from '../validate.js';

interface ControlsViewProps {
  expanded: boolean;
  onToggle: () => void;
  onHide: () => void;
  onClose: () => void;
}

export function WindowControlsView({ expanded, onToggle, onHide, onClose }: ControlsViewProps) {
  const inert = !expanded;
  return (
    <aside
      className={expanded ? 'controls expanded' : 'controls'}
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') onToggle();
      }}
    >
      <button
        type="button"
        className="round"
        aria-label="Fensterknöpfe zeigen/ausblenden"
        aria-expanded={expanded}
        data-arrow={expanded ? 'up' : 'down'}
        onClick={onToggle}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path
            d={expanded ? 'M2 7.5L6 3.5L10 7.5' : 'M2 4.5L6 8.5L10 4.5'}
            stroke="currentColor"
            strokeWidth="1.5"
            fill="none"
          />
        </svg>
      </button>
      <button
        type="button"
        className="round collapsible"
        aria-label="Lobby schließen"
        inert={inert}
        onClick={onClose}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M2 2L10 10M10 2L2 10" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </button>
      <button
        type="button"
        className="round collapsible"
        aria-label="Lobby verstecken"
        inert={inert}
        onClick={onHide}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M2 6H10" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </button>
    </aside>
  );
}

export function WindowControls({ onHide, onClose }: { onHide: () => void; onClose: () => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <WindowControlsView
      expanded={expanded}
      onToggle={() => {
        setExpanded((value) => !value);
      }}
      onHide={onHide}
      onClose={onClose}
    />
  );
}

function SleepingModerator() {
  return (
    <li className="sleeping">
      <span className="avatar">
        <Mascot name="moderator" idle />
      </span>
      <span className="name">Moderator</span>
      <span className="activity">schläft…</span>
    </li>
  );
}

function ActiveList({ members }: { members: LobbyView['active'] }) {
  const sorted = sortByAttention(members);
  const labels = memberLabels(sorted);
  return (
    <ul className="active" data-tauri-drag-region>
      {!sorted.some(isModerator) && <SleepingModerator />}
      {sorted.map((m, index) => (
        <li key={m.key} className={waitsForUser(m) ? 'alert' : ''}>
          <span className="avatar">
            <Mascot name={m.agentName} />
            {waitsForUser(m) && (
              <span className="badge" role="img" aria-label="wartet auf dich">
                !
              </span>
            )}
            <span
              className={`dot ${STATE_CLASS[m.state]}`}
              role="img"
              aria-label={STATE_TEXT[m.state]}
            />
          </span>
          <span className="name">{labels[index]}</span>
          <span className="activity">{activityText(m)}</span>
        </li>
      ))}
    </ul>
  );
}

function UsageCorner({ usage }: { usage: NonNullable<LobbyView['usage']> }) {
  const { text, label } = usageDisplay(usage);
  return (
    <span className="usage" role="img" title={label} aria-label={label}>
      <svg className="usage-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle className="usage-track" cx="18" cy="18" r="15" pathLength="100" />
        <circle
          className="usage-arc"
          cx="18"
          cy="18"
          r="15"
          pathLength="100"
          strokeDasharray={ringFill(usage.fiveHourPercent)}
        />
      </svg>
      <span className="usage-text">{text}</span>
    </span>
  );
}

export function Lobby({ view, connected }: { view: LobbyView | null; connected: boolean }) {
  if (!connected) return <p className="notice">Verbindung zum Dienst fehlt</p>;
  if (view === null) return <p className="notice">Lade …</p>;
  return (
    <>
      <ActiveList members={view.active} />
      <div className="lobby-footer">
        <ul className="idle" data-tauri-drag-region>
          {view.idle
            .filter((name) => !isModerator({ role: 'moderator', agentName: name }))
            .map((name, index) => (
              <li
                key={`${name}-${String(index)}`}
                className="avatar idle-avatar"
                title={idleLabel(name)}
              >
                <Mascot name={name} idle />
              </li>
            ))}
        </ul>
        {view.usage !== undefined && <UsageCorner usage={view.usage} />}
      </div>
    </>
  );
}

export function App() {
  const [view, setView] = useState<LobbyView | null>(null);
  const [connected, setConnected] = useState(true);

  useEffect(
    () =>
      startLobbyController({
        poll: (etag) => pollLobby(callBackend, etag),
        playAlert,
        onView: setView,
        onConnection: setConnected,
        isHidden: () => document.hidden,
        now: () => Date.now(),
      }),
    [],
  );

  return (
    <>
      <main data-tauri-drag-region>
        <Lobby view={view} connected={connected} />
      </main>
      <WindowControls onHide={() => void hideWindow()} onClose={() => void closeWindow()} />
    </>
  );
}
