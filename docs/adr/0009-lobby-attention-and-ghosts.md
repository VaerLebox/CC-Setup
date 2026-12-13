# 0009 – Lobby: Alarm bis Marc antwortet, „wartet auf GitHub-Prüfungen“, Geister-Fix

- Status: vorgeschlagen
- Datum: 2026-12-13
- Issue: #210
- Ergänzt ADR 0007 (Agenten-Lobby), Abschnitte 2 bis 4. Alles dort Entschiedene gilt weiter,
  außer wo diese ADR es ausdrücklich ändert. Bedrohungsmodell: `docs/threat-models/agent-lobby.md`.
- Geprüft gegen: Hook-Referenz code.claude.com/docs/en/hooks (Stand 2026-12-13).

## Kurzfassung (für Marc)

- **Alarm, bis du antwortest:** Endet die Runde des Moderators und läuft nichts mehr im
  Hintergrund, legt der Hook eine kleine Merkdatei „braucht Marc“ an. Solange sie existiert,
  zeigt die Lobby rotes „!“ und spielt beim Erscheinen einen Ton. Nur deine eigene Eingabe
  (oder Esc/Neustart der Sitzung) löscht sie, spätere Werkzeug-Ereignisse nicht.
- **„wartet auf GitHub-Prüfungen“:** Claude Code verrät dem `Stop`-Hook direkt, welche
  Hintergrund-Aufgaben noch laufen. Ist darunter `gh pr checks … --watch` oder `gh run watch`,
  zeigt die Lobby diesen Text ohne Alarm.
- **Geister:** Beim Ende eines Unter-Agenten legt der Hook einen „Grabstein“ an. Ein Agent mit
  Grabstein wird nie mehr angezeigt, egal in welcher Reihenfolge die Hook-Aufrufe ankommen.

## Kontext

- Der Zustand eines Mitglieds steht heute in genau einer Datei mit dem **letzten** Ereignis
  (ADR 0007, Abschnitt 3). Ein `Stop` ohne laufende Agenten ergibt „wartet auf dich“ mit „!“, aber
  ohne Ton; jedes spätere Ereignis überschreibt ihn.
- Alle Lobby-Hooks laufen mit `"async": true`. Laut Doku startet jede Ausführung einen eigenen
  Hintergrundprozess, eine Reihenfolge ist nicht garantiert. Ein spätes `PostToolUse` kann die von
  `SubagentStop` gelöschte Agentendatei neu anlegen („Geist“, bis 30 min sichtbar).

## Doku-Befund (Hook-Referenz)

- **`Stop`** liefert neben den gemeinsamen Feldern `stop_hook_active`, `last_assistant_message`,
  `background_tasks` und `session_crons`. `background_tasks` beschreibt laut Doku jede noch
  laufende Aufgabe („in-flight“) mit `id`, `type` (`shell`, `subagent`, `monitor`, `workflow`,
  `teammate`, `cloud session`, `MCP task`, sonst Rohwert), `status`, `description` (Freitext) sowie
  `command` (nur `shell`/`monitor`, bis 1000 Zeichen) und `agent_type` (nur `subagent`). Das Feld
  ist vorhanden, wenn die Aufgabenliste erreichbar ist, und leer, wenn nichts läuft. Damit
  unterscheidet der Hook „fertig“ von „pausiert, wartet auf Hintergrundarbeit“ **direkt beim
  `Stop`** – ein Mitschreiben von `PreToolUse` mit `run_in_background` ist unnötig.
- **`PreToolUse`** (Bash) enthält `tool_input.run_in_background`; wird hier nicht gebraucht.
- **`UserPromptSubmit`** liefert `prompt` (und ggf. `session_title`). Laut Doku feuert es **nicht
  nur bei Eingaben von Marc**, sondern auch, wenn ein geplanter Task (`/loop`, Cron) feuert, ein
  **Hintergrund-Unter-Agent an seine Sitzung zurückmeldet** oder eine andere Sitzung eine Nachricht
  schickt. Ein Feld, das diese Fälle unterscheidet, gibt es nicht.
- **Fertige Hintergrund-Befehle** (`Bash` mit `run_in_background`): Die Doku nennt sie nicht als
  Auslöser von `UserPromptSubmit`; ein Fehlerbericht (anthropics/claude-code #74982) meldet, dass
  dafür gar kein Hook feuert und Claude ohne `UserPromptSubmit` weiterarbeitet. Es gibt kein
  dokumentiertes Ereignis „Hintergrund-Befehl fertig“ (`TaskCompleted` gilt für die Aufgabenliste
  von `TaskCreate`, `Notification` `agent_completed` nur bei offener Agentenansicht).

**Folgerung:** Der Alarm darf nicht an „das letzte Ereignis“ gebunden sein (Weiterarbeit nach
Hintergrund-Benachrichtigungen überschreibt es), und nicht jedes `UserPromptSubmit` ist Marc.

## Entscheidung

### 1. Merkdatei „braucht Marc“ (eigene Datei, kein Lese-Ändern-Schreiben)

- Bei `Stop` der Hauptsitzung (ohne `agent_id`) wertet der Hook `background_tasks` aus (höchstens
  50 Einträge; nur `type` und die ersten 300 Zeichen von `command`, beides nie gespeichert):
  - Eintrag mit `type: 'subagent'` → `waitingOn: 'agents'`;
  - sonst `shell`/`monitor` mit `command` aus der festen Liste (unten) → `waitingOn: 'checks'`;
  - sonst (leer, fehlend oder nur unbekannte Aufgaben) → **braucht Marc**: zusätzlich zur
    Sitzungsdatei die Merkdatei `needs-user-<sessionId>.json` schreiben.
  - Fehlt `background_tasks` (Aufgabenliste nicht erreichbar), gilt es als leer.
- Gelöscht wird die Merkdatei nur bei: `UserPromptSubmit` von Marc (siehe 2), `Interrupt` (Marc hat
  Esc gedrückt), `SessionStart`, `SessionEnd`, Alterung (4 h wie `paused`).
- Weil die Merkdatei eine eigene Datei ist, überschreiben spätere `PreToolUse`/`PostToolUse`
  derselben Sitzung sie nie; es gibt kein Lesen-Ändern-Schreiben und damit kein Rennen.

### 2. Marc oder Automatik bei `UserPromptSubmit`

- Der Hook prüft nur den **Anfang** von `prompt` gegen eine feste Präfixliste automatischer
  Eingaben (Ausgangswert: `<task-notification>`; vom Hook-Issue am echten Verhalten zu bestätigen
  und per Test festzuschreiben). Treffer → Automatik: Sitzungsdatei schreiben, Merkdatei bleiben
  lassen. Kein Treffer → Marc: Merkdatei löschen. Der Prompt wird nie gespeichert.
- Fehlklassifizierung fällt **sicher in Richtung heutiges Verhalten**: Wird eine Automatik-Eingabe
  für Marc gehalten, endet der Alarm zu früh (wie heute), es entsteht kein Dauer-Alarm.

### 3. Feste Liste „GitHub-Prüfungen“

Regulärer Ausdruck auf die ersten 300 Zeichen von `command` (ohne Verschachtelung, linear):
`(?:^|&&\s*|;\s*)gh (?:pr checks\b[^;&|]*--watch\b|run watch\b)`. Erfasst z. B.
`gh pr checks 42 --watch`, `cd /repo && gh run watch 123`. Alles andere zählt nicht.

### 4. Grabstein gegen Geister

- `SubagentStop` schreibt zuerst `gone-<agentId>.json` (Datensatz mit `marker: 'agent-gone'`,
  `sessionId`, `agentId`) und löscht dann `agent-<agentId>.json`.
- Die Ableitung in `packages/shared` ignoriert jeden Agenten, zu dem ein Grabstein existiert –
  unabhängig von Zeitstempeln und Reihenfolge. Der Hook überspringt außerdem das Schreiben von
  `agent-<id>.json`, wenn der Grabstein schon existiert (Optimierung, nicht Sicherheitsgarantie).
- Aufräumen: Bei `SubagentStop` und `Stop` löscht der Hook Grabsteine älter als **10 min**
  zusammen mit einer eventuell nachträglich entstandenen `agent-<id>.json` (späte Hook-Aufrufe
  kommen nach Sekunden, nicht Minuten). `SessionEnd` löscht alle Grabsteine der Sitzung, die
  24-h-Alterung bei `SessionStart` erfasst die neuen Dateimuster mit.

### 5. Zustandstabelle Moderator (ersetzt für die Hauptsitzung die Regel 2 aus ADR 0007, Abschnitt 3)

Erste passende Zeile gewinnt. „Laufende Agenten“ = Agentendatensätze derselben Sitzung in
`working`/`thinking`, nicht veraltet, ohne Grabstein.

| Merkdatei | Letztes Ereignis der Sitzung                                        | `state`    | `activity`           | „!“/oben | Ton              |
| --------- | ------------------------------------------------------------------- | ---------- | -------------------- | -------- | ---------------- |
| egal      | `PermissionRequest`, `Notification`, `PreToolUse` `AskUserQuestion` | wie bisher | wie bisher           | ja       | ja (bisher)      |
| egal      | `StopFailure`                                                       | `paused`   | `error`              | nein     | nein             |
| ja        | alles andere (`Stop`, Werkzeuge, Automatik-`UserPromptSubmit`, …)   | `question` | `waiting`            | ja       | ja, beim Wechsel |
| nein      | `Stop` mit `waitingOn: 'agents'` **oder** laufende Agenten          | `paused`   | `waiting-for-agents` | nein     | nein             |
| nein      | `Stop` mit `waitingOn: 'checks'`                                    | `paused`   | `waiting-for-checks` | nein     | nein             |
| nein      | `Stop` ohne `waitingOn` (alter Hook), `SessionStart`, `Interrupt`   | `paused`   | `waiting`            | ja       | nein (bisher)    |
| nein      | alles andere                                                        | wie bisher | wie bisher           | –        | –                |

- Ton: unverändert über `needsAttention` in `apps/agent-lobby/src/attention.ts` (Wechsel in
  `question`), d. h. ein Ton je neuem Alarm, höchstens einmal je 30 s, keine Schleife.
- Sortierung: Alarm-Mitglieder nach oben, aber unterhalb der Regel „Moderator oben“ aus #206.
- Neue Tätigkeit `waiting-for-checks`, Text „wartet auf GitHub-Prüfungen“; zählt nicht zu den
  wartenden Tätigkeiten (`waitsForUser`), also kein „!“.
- „Erkennung endet nachvollziehbar“: `waitingOn` hängt am `Stop`-Datensatz; das nächste Ereignis
  der Sitzung (Weiterarbeit nach der Benachrichtigung) überschreibt ihn; sonst Alterung nach 4 h.

## Gemeinsame Typen (Vorschlag für `packages/shared`, kein Code)

```ts
// lobby-types.ts – LOBBY_RECORD_VERSION bleibt 1 (nur optionale Felder, alte Dateien gültig)
export const LOBBY_HOOK_EVENTS = [, /* bisher */ 'SubagentStop'] as const; // nur in Grabsteinen
export const LOBBY_WAITING_ON = ['agents', 'checks'] as const;
export type LobbyWaitingOn = (typeof LOBBY_WAITING_ON)[number];
export const LOBBY_MARKERS = ['needs-user', 'agent-gone'] as const;
export type LobbyMarker = (typeof LOBBY_MARKERS)[number];

interface LobbyMemberRecord {
  // … bisherige Felder …
  /** Nur bei event 'Stop' ohne agentId */
  waitingOn?: LobbyWaitingOn;
  /** Merk-/Grabstein-Datensatz statt Zustand:
   *  'needs-user' ⇔ event 'Stop', ohne agentId;  'agent-gone' ⇔ event 'SubagentStop', mit agentId */
  marker?: LobbyMarker;
}
// LOBBY_ACTIVITIES + 'waiting-for-checks' (Label „wartet auf GitHub-Prüfungen“)
export const LOBBY_GONE_MARKER_MS = 10 * 60_000; // Aufräumgrenze im Hook (Konstante gespiegelt)
```

- `parseLobbyMemberRecord` verwirft widersprüchliche Kombinationen (z. B. `SubagentStop` ohne
  `marker`, `waitingOn` an anderem Ereignis, `needs-user` mit `agentId`).
- `buildLobbySnapshot` trennt Marker von Zustandsdatensätzen, bevor „neuester je Mitglied“
  gebildet wird; Marker erscheinen nie selbst als Mitglied.
- Dateinamen (Hook schreibt, Dienst liest; `MEMBER_FILE` in
  `apps/agent-dashboard/src/server/lobby-source.ts` erweitern):
  `session-<sessionId>.json`, `agent-<agentId>.json`, **neu** `needs-user-<sessionId>.json`,
  `gone-<agentId>.json`. Grenzen (1 KiB je Datei, 50 Dateien, 24 h) gelten unverändert.

## Alternativen

- **Flag im Sitzungsdatensatz** (Hook liest alten Datensatz und trägt das Flag weiter): verworfen,
  weil zwei parallele async-Hooks dabei das Flag verlieren können (Lesen-Ändern-Schreiben-Rennen).
- **Hintergrund-Befehle per `PreToolUse` mit `run_in_background` mitschreiben:** verworfen; `Stop`
  liefert `background_tasks` direkt, das Ende eines Befehls wäre ohnehin nicht als Hook sichtbar.
- **Zeitstempel-Vergleich statt Grabstein** (Agentendatei älter als Stop-Zeit ignorieren): `ts`
  ist die Laufzeit des Hook-Prozesses, nicht der Ereigniszeitpunkt; bei Überholung unzuverlässig.
- **Hooks synchron statt async:** beseitigt Rennen, verlangsamt aber jeden Werkzeugaufruf und
  widerspricht T-1 (Hook darf Claude Code nie stören). Verworfen.
- **Alle `UserPromptSubmit` als Marc werten:** Hintergrund-Agenten würden den Alarm stillschweigend
  beenden. Verworfen zugunsten der Präfixliste mit sicherem Rückfall.

## Folgen

- Positiv: Ton bei jeder echten Wartesituation; Alarm bleibt bis zur Antwort; keine Geister;
  einfache, rennfreie Dateioperationen ohne neue Abhängigkeiten.
- Negativ: Zwei neue Dateiarten; die Präfixliste ist eine beobachtete, nicht dokumentierte
  Eigenschaft von Claude Code und kann bei Updates veralten (Rückfall: Alarm endet zu früh).
- Sicherheit: neue Eingaben `background_tasks[].command`, `type` und `prompt` werden nur gegen feste
  Muster geprüft und nie gespeichert; Größenbegrenzung bleibt (stdin 64 KiB, 50 Einträge,
  300 Zeichen). Bedrohungsmodell wird im Hook-Issue ergänzt.

## Umsetzung

1. #212 – `packages/shared` (Typen, Validierung, Ableitung), Dashboard-Leser (`MEMBER_FILE`), Lobby
   (Text `waiting-for-checks`, Tests für Ton und „!“) – backend
2. #213 – Hook `.claude/hooks/lobby-event.mjs` und Bedrohungsmodell – geschützt, Marcs Freigabe,
   security – devops. Hängt ab von #212.
