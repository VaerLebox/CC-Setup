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
  waitsForUser,
} from '../display.js';
import { Mascot } from './Mascot.js';
import { callBackend, closeWindow, hideWindow, playAlert } from '../tauri.js';
import type { LobbyView } from '../validate.js';

export function WindowControls({ onHide, onClose }: { onHide: () => void; onClose: () => void }) {
  return (
    <aside className="controls" data-tauri-drag-region>
      <button type="button" className="round" aria-label="Lobby schließen" onClick={onClose}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M2 2L10 10M10 2L2 10" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </button>
      <button type="button" className="round" aria-label="Lobby verstecken" onClick={onHide}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
          <path d="M2 6H10" stroke="currentColor" strokeWidth="1.5" fill="none" />
        </svg>
      </button>
    </aside>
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

export function Lobby({ view, connected }: { view: LobbyView | null; connected: boolean }) {
  if (!connected) return <p className="notice">Verbindung zum Dienst fehlt</p>;
  if (view === null) return <p className="notice">Lade …</p>;
  return (
    <>
      <ActiveList members={view.active} />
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
