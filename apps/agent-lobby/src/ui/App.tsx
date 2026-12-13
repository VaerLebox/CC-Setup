import { useEffect, useState } from 'react';
import { pollLobby } from '../client.js';
import { startLobbyController } from '../controller.js';
import {
  ACTIVITY_TEXT,
  STATE_CLASS,
  STATE_TEXT,
  avatarLetter,
  idleLabel,
  memberLabels,
} from '../display.js';
import { callBackend, closeWindow, hideWindow, playAlert } from '../tauri.js';
import type { LobbyView } from '../validate.js';

export function Header({ onHide, onClose }: { onHide: () => void; onClose: () => void }) {
  return (
    <header data-tauri-drag-region>
      <span className="title" data-tauri-drag-region>
        Agenten-Lobby
      </span>
      <button type="button" onClick={onHide}>
        Verstecken
      </button>
      <button type="button" aria-label="Lobby schließen" onClick={onClose}>
        ×
      </button>
    </header>
  );
}

function ActiveList({ members }: { members: LobbyView['active'] }) {
  const labels = memberLabels(members);
  return (
    <ul className="active">
      {members.map((m, index) => (
        <li
          key={m.key}
          className={m.state === 'permission' || m.state === 'question' ? 'alert' : ''}
        >
          <span className="avatar">
            {avatarLetter(m.agentName)}
            <span
              className={`dot ${STATE_CLASS[m.state]}`}
              role="img"
              aria-label={STATE_TEXT[m.state]}
            />
          </span>
          <span className="name">{labels[index]}</span>
          <span className="activity">{ACTIVITY_TEXT[m.activity]}</span>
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
      {view.active.length === 0 ? (
        <p className="notice">Niemand arbeitet gerade</p>
      ) : (
        <ActiveList members={view.active} />
      )}
      <ul className="idle">
        {view.idle.map((name, index) => (
          <li
            key={`${name}-${String(index)}`}
            className="avatar idle-avatar"
            title={idleLabel(name)}
          >
            {avatarLetter(name)}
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
      <Header onHide={() => void hideWindow()} onClose={() => void closeWindow()} />
      <main>
        <Lobby view={view} connected={connected} />
      </main>
    </>
  );
}
