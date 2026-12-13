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
  bleiben orange Box und rotes „!“, beim Erscheinen spielt einmal ein Ton. Nur deine eigene
  Eingabe (oder Esc/Neustart der Sitzung) löscht sie, spätere Werkzeug-Ereignisse nicht.
- **Text läuft weiter:** Der Alarm ist ein eigenes Merkmal (`needsUser`), unabhängig vom
  Tätigkeitstext. Arbeitet der Moderator weiter, zeigt die Box z. B. „tippt Befehle“ oder
  „wartet auf frontend“; „wartet auf dich“ nur, wenn sonst nichts zutrifft. Kein neuer Ton bei
  Textwechseln.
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

### 5. Alarm und Tätigkeitstext getrennt (ersetzt für die Hauptsitzung die Regel 2 aus ADR 0007, Abschnitt 3)

Marcs Präzisierung in #210: Der Alarm (orange Box, „!“, Sortierung, Ton) bleibt, solange die
Merkdatei existiert; der **Tätigkeitstext folgt dagegen weiter dem letzten Ereignis**. Deshalb
zwei unabhängige Ableitungen:

**a) Alarm-Merkmal `needsUser` (neues boolesches Feld am `LobbyMember`):**
`needsUser = true` genau dann, wenn für die Sitzung eine gültige, nicht veraltete Merkdatei
existiert (nur Moderator; Agenten haben nie `needsUser`). Sonst fehlt das Feld (= `false`).

**b) `state`/`activity` aus dem letzten Ereignis, wie bisher, mit diesen Zeilen für den Moderator**
(erste passende Zeile gewinnt; „laufende Agenten“ = Agentendatensätze derselben Sitzung in
`working`/`thinking`, nicht veraltet, ohne Grabstein; die Merkdatei spielt hier **keine** Rolle):

| Letztes Ereignis der Sitzung                                        | `state`    | `activity`                           |
| ------------------------------------------------------------------- | ---------- | ------------------------------------ |
| `PermissionRequest`, `Notification`, `PreToolUse` `AskUserQuestion` | wie bisher | wie bisher                           |
| `StopFailure`                                                       | `paused`   | `error`                              |
| `Stop` mit `waitingOn: 'agents'` **oder** laufende Agenten          | `paused`   | `waiting-for-agents` + `waitingFor`  |
| `Stop` mit `waitingOn: 'checks'`                                    | `paused`   | `waiting-for-checks`                 |
| `Stop` ohne `waitingOn`, `SessionStart`, `Interrupt`                | `paused`   | `waiting` („wartet auf dich“)        |
| alles andere (Werkzeuge, Automatik-`UserPromptSubmit`, …)           | wie bisher | wie bisher (z. B. `running-command`) |

Beispiele: Merkdatei + späteres `PreToolUse` Bash → `needsUser: true`, „tippt Befehle“.
Merkdatei + Agent `frontend` läuft → `needsUser: true`, „wartet auf frontend“. Merkdatei +
`Stop` ohne Laufendes → `needsUser: true`, „wartet auf dich“. Merkdatei + `StopFailure` →
`needsUser: true`, „hat sich verschluckt“.

**Lobby-Regeln stützen sich auf `needsUser`:**

- „!“ und orange Box: `waitsForUser(m)` = `m.needsUser === true` **oder** wie bisher
  (`permission`/`question` bzw. wartende Tätigkeit). `waiting-for-checks` und
  `waiting-for-agents` allein zählen nicht.
- Ton: `needsAttention` in `apps/agent-lobby/src/attention.ts` meldet zusätzlich einen Ton, wenn
  `needsUser` eines Mitglieds von `false`/fehlend auf `true` wechselt (bisherige Regel für
  `permission`/`question` bleibt). Wechsel des Tätigkeitstexts bei bleibendem `needsUser` lösen
  keinen Ton aus; weiterhin höchstens ein Ton je 30 s, kein Ton beim ersten Laden.
  Ein erneuter `Stop` bei bereits gesetztem `needsUser` löst bewusst keinen zweiten Ton aus
  (kein Wechsel von `false` auf `true`); gewollt, um Doppel-Töne zu vermeiden.
- Sortierung: `needsUser`-Mitglieder nach oben (über `sortByAttention`), aber unterhalb der Regel
  „Moderator oben“ aus #206.
- Neue Tätigkeit `waiting-for-checks`, Text „wartet auf GitHub-Prüfungen“.
- „Erkennung endet nachvollziehbar“: `waitingOn` hängt am `Stop`-Datensatz; das nächste Ereignis
  der Sitzung (Weiterarbeit nach der Benachrichtigung) überschreibt ihn; sonst Alterung nach 4 h.

## Gemeinsame Typen (Vorschlag für `packages/shared`, kein Code)

```ts
// lobby-types.ts – LOBBY_RECORD_VERSION bleibt 1 (nur optionale Felder, alte Dateien gültig)
export const LOBBY_HOOK_EVENTS = [...bisherigeEvents, 'SubagentStop'] as const; // nur in Grabsteinen
export const LOBBY_WAITING_ON = ['agents', 'checks'] as const;
export type LobbyWaitingOn = (typeof LOBBY_WAITING_ON)[number];
export const LOBBY_MARKERS = ['needs-user', 'agent-gone'] as const;
export type LobbyMarker = (typeof LOBBY_MARKERS)[number];

interface LobbyMember {
  // … bisherige Felder …
  /** true ⇔ gültige Merkdatei „braucht Marc“ der Sitzung (nur role 'moderator'); sonst weggelassen.
   *  Unabhängig von state/activity: steuert „!“, orange Box, Sortierung und Ton. */
  needsUser?: true;
}
// LOBBY_SNAPSHOT_VERSION bleibt 1 (optionales Feld; ältere Lobby ignoriert es)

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
- **Alarm als `state: 'question'` mit fester Tätigkeit `waiting`:** verworfen (Marcs Präzisierung
  in #210), weil der Text dann „wartet auf dich“ einfriert, obwohl der Moderator weiterarbeitet.
- **Alle `UserPromptSubmit` als Marc werten:** Hintergrund-Agenten würden den Alarm stillschweigend
  beenden. Verworfen zugunsten der Präfixliste mit sicherem Rückfall.

## Folgen

- Positiv: Ton bei jeder echten Wartesituation; Alarm bleibt bis zur Antwort, der Text zeigt
  trotzdem, was der Moderator gerade tut; keine Geister;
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

## Nachtrag (#243): Fragen-Board steuert den Alarm

- Status: umgesetzt mit Issue #243, ersetzt die Abschnitte 1 und 2 und die Frageerkennung bei
  `Stop` (R4 und Folgen dazu).
- **Problem:** Die Merkdatei bei `Stop`, die Fragezeichen-Erkennung und die Präfixliste für
  Automatik-Eingaben waren Vermutungen. Jede Eingabe von Marc löschte den Alarm, auch eine, die die
  Frage nicht beantwortet („ich teste kurz“); danach entstand er neu mit Ton.
- **Entscheidung:** Der Moderator legt offene Fragen an Marc selbst auf ein **Fragen-Board** und
  nimmt sie erst herunter, wenn Marc geantwortet hat (`node scripts/lobby-board.mjs add|done|list|clear`).
  Das Board ist die Datei `board-<sessionId>.json` im Zustandsordner (höchstens 5 Einträge, 1 KiB).
  `needsUser` gilt genau dann, wenn das Board der Sitzung mindestens einen Eintrag hat, der nicht
  älter als `LOBBY_STALE_WAITING_MS` ist; der Tätigkeitstext folgt wie bisher dem letzten Ereignis.
- **Ton:** nur bei einer neuen Eintrags-ID (`questionIds` im Snapshot), nicht bei Tätigkeitswechseln
  und nicht beim Neustart der Lobby. Erlaubnis-Abfragen alarmieren unverändert direkt.
- **Entfällt:** Merkdatei `needs-user`, Marker `needs-user`, `endsWithQuestion`,
  `AUTOMATIC_PROMPT_PREFIXES`, Löschen per `UserPromptSubmit`/`Interrupt`/`SessionStart`. `Stop`
  allein löst keinen Alarm mehr aus.
- **Sitzungs-ID:** Das Kommando liest `CLAUDE_CODE_SESSION_ID` aus der Bash-Umgebung von Claude
  Code (entspricht der `session_id` der Hooks, am 13.12.2026 per Abgleich mit der Sitzungsdatei
  belegt).
- **Fail-visible:** Ist die Board-Datei beschädigt oder unlesbar, zeigt die Lobby den Alarm.
- **Folgen:** Die Regel für den Moderator (Frage stellen → `add`, Antwort erhalten → `done`) steht in
  `.claude/agents/moderator.md` (separat mit Marcs Freigabe). Ohne diese Regel gibt es keinen
  Frage-Alarm. Klick-Abhaken in der Lobby ist ein möglicher späterer Schritt.
