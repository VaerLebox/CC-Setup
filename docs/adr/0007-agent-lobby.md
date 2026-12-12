# 0007 – Agenten-Lobby: Tauri-Desktop-App mit Live-Zuständen aus Claude-Code-Hooks

- Status: akzeptiert (2026-12-12)
- Datum: 2026-12-12
- Issue: #152 (Teil der Vision #149)
- Baut auf ADR 0002 (Agenten-Dashboard) auf. Alles dort Entschiedene gilt weiter, außer wo
  diese ADR es ausdrücklich ändert.
- Bedrohungsmodell: `docs/threat-models/agent-lobby.md` (#156). Die dort festgelegten
  Gegenmaßnahmen sind Teil dieser Entscheidung.
- Entscheidungen Marc (2026-12-12, Kommentar in #152): (1) Laufzeit Tauri 2. (2) Der Hook darf
  eine Kurzbeschreibung des Auftrags (höchstens 80 Zeichen) speichern, nie Prompts, Befehle
  oder Dateiinhalte. (3) Eine unsignierte App aus CI ist in Ordnung (keine Code-Signatur).

## Kurzfassung (für Marc)

**Empfehlung:** Die Lobby wird ein kleines, echtes Windows-Programm, gebaut mit **Tauri 2**.
Es zeigt live, wer gerade arbeitet, denkt, eine Erlaubnis braucht oder eine Frage hat, und
spielt in den beiden letzten Fällen einmal einen Ton.

**Warum Tauri?**

- **Klein und automatisch aktuell:** Tauri nutzt die in Windows 11 eingebaute Browser-Engine
  (WebView2), die Windows selbst aktualisiert. Das Programm ist nur wenige MB groß. Electron
  bringt dagegen eine eigene Chromium-Kopie (> 100 MB) mit, die wir alle paar Wochen selbst
  aktualisieren müssten, um sicher zu bleiben.
- **Kann alles, was du willst:** immer im Vordergrund, ohne Rahmen, verschiebbar, eigener
  Eintrag in der Taskleiste – das sind fertige Einstellungen. Den Ton spielt das Programm selbst
  ab, damit er im Lautstärkemixer als eigener Eintrag „Agenten-Lobby“ erscheint.
- **Preis:** Ein kleiner Teil (Fensterrahmen, Ton) ist in der Sprache Rust geschrieben. Gebaut
  wird das Programm nur in GitHub Actions auf Windows; auf deinem PC muss dafür nichts
  installiert werden. Ein Skript holt das fertige, geprüfte Programm und legt die Verknüpfung an.

**Woher kommen die Zustände?** Claude Code meldet bei bestimmten Ereignissen (Werkzeug startet,
Erlaubnis nötig, Agent startet/endet …) an ein kleines Skript („Hook“). Das schreibt **nur
Kurzinfos** (Zeit, Ereignis, Agentenname, Werkzeugname, Kurzbeschreibung des Auftrags) in eine
Datei in WSL – keine Prompts, keine Befehle, keine Dateiinhalte. Der schon vorhandene
Dashboard-Dienst liest diese Datei und gibt der Lobby jede Sekunde den aktuellen Stand. Dafür
muss die geschützte Datei `.claude/settings.json` geändert werden – das brauchst du nur einmal
freizugeben.

**Was passiert mit der Browser-Übersicht?** Sie bleibt vorerst. Die Lobby zeigt „wer tut gerade
was“, die Browser-Übersicht weiter Issues, PRs und Prüfungen. Ob die alte Ansicht später
wegfällt oder in die Lobby wandert, entscheiden wir, wenn die Lobby eine Weile läuft.

## Kontext

- Anforderungen aus #152: eigene App mit Taskleisten-Eintrag; ohne Rahmen/Titelleiste,
  verschiebbar; immer im Vordergrund (außer Marc versteckt sie per eigenem Knopf, Zurückholen
  über die Taskleiste); aktive Agenten oben mit Status-Punkt und Kurzbeschreibung, untätige grau
  unten; Ton bei „braucht Erlaubnis“/„Rückfrage“ als eigene Audio-Sitzung im
  Windows-Lautstärkemixer; Zustände automatisch aus Claude Code; nur lesend, nur `127.0.0.1`,
  keine Cloud; Windows-CI grün.
- Claude Code läuft in WSL2 (Ubuntu), die Lobby auf Windows 11. WSL läuft im NAT-Modus mit
  Localhost-Weiterleitung (ADR 0002): Windows erreicht einen Dienst, der in WSL an `127.0.0.1`
  gebunden ist, unter `http://127.0.0.1:<port>`. Die Gegenrichtung (WSL erreicht einen
  Windows-Dienst unter `127.0.0.1`) funktioniert im NAT-Modus **nicht**.
- Bestehend (#4, #11, #142, #148): `apps/agent-dashboard` – Sammeldienst in WSL
  (`node:http`, nur `GET`, nur `127.0.0.1:4317`, Host-Prüfung, `Sec-Fetch-Site`-Prüfung, CSP)
  plus React-Oberfläche im Edge-App-Fenster; Start/Stopp per `scripts/agent-dashboard.cmd`
  (`--hidden`, `--stop`) und `scripts/dashboard.mjs`; Verknüpfungen per
  `scripts/install-dashboard-shortcuts.ps1`. ADR 0002 hat Live-Aktivität über Hooks als
  „Phase 2“ zurückgestellt, bis Marc die Änderung an geschützten Dateien freigibt.
- In `.claude/settings.json` gibt es bereits Hooks (`PreToolUse` → `guard.mjs`,
  `PostToolUse` → `format.mjs`); Hook-Skripte liegen in `.claude/hooks/` und werden mit
  `pnpm test:hooks` (`node --test`) geprüft.
- CI (`.github/workflows/ci.yml`) läuft auf `ubuntu-latest` und `windows-latest`, ohne
  Rust-Werkzeugkette im Repo.

## Recherche

Geprüft am 2026-12-12.

### Desktop-Laufzeit

Versionen aus der npm-Registry (`npm view`): `@tauri-apps/cli` 2.13.0 und `@tauri-apps/api`
2.13.0 (beide 2026-11-28), `electron` 45.7.0 (2026-12-10), `electron-builder` 26.18.0,
`@neutralinojs/neu` 11.8.0.

| Kriterium                       | **Tauri 2** (empfohlen)                                                                                                                           | Electron                                                                                                   | Edge-App-Fenster (heute)     | Neutralinojs / .NET-WPF / PowerShell                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------- |
| Größe                           | wenige MB, nutzt System-WebView2                                                                                                                  | > 100 MB (eigene Chromium-Kopie)                                                                           | 0                            | klein / mittel / 0                                   |
| Sicherheitsupdates Web-Engine   | WebView2 „Evergreen“, aktualisiert Windows selbst                                                                                                 | nur die letzten 3 Hauptversionen werden gepflegt → wir müssen ständig nachziehen                           | Edge, automatisch            | WebView2 / – / –                                     |
| Sicherheitsmodell               | Capabilities: Fenster-/IPC-Befehle sind standardmäßig gesperrt und einzeln freizugeben                                                            | gut, aber viele Schalter (`contextIsolation`, `sandbox`, …) korrekt setzen                                 | Browser                      | schwächer / – / –                                    |
| Immer im Vordergrund            | `alwaysOnTop` (Fensterkonfiguration)                                                                                                              | `setAlwaysOnTop`                                                                                           | **nicht möglich**            | ja / ja / umständlich                                |
| Ohne Rahmen, verschiebbar       | `decorations: false` + `data-tauri-drag-region` + Recht `core:window:allow-start-dragging`                                                        | `frame: false` + `-webkit-app-region: drag`                                                                | nein                         | ja                                                   |
| Taskleisten-Eintrag, minimieren | Standard (`skipTaskbar: false`), `minimize()` mit Recht `core:window:allow-minimize`                                                              | Standard                                                                                                   | Edge-Eintrag                 | ja                                                   |
| Eigene Audio-Sitzung            | Ton nativ im App-Prozess abspielen (siehe unten) → eigener Mixer-Eintrag                                                                          | Ton läuft im App-Prozessbaum, erscheint unter App-Namen                                                    | **nein**, Ton gehört zu Edge | ja / ja / gehört zu `powershell.exe`                 |
| Build in Windows-CI             | Rust + MSVC auf `windows-latest`; `tauri build --no-bundle` erzeugt nur die `.exe`                                                                | Node; Paketierung mit electron-builder                                                                     | entfällt                     | eigenes SDK / .NET-SDK / –                           |
| Werkzeugkette im TS-Monorepo    | Oberfläche bleibt React/Vite/TypeScript; dazu ein kleiner Rust-Teil (`src-tauri`), der **nur in CI** gebaut wird; `pnpm verify` braucht kein Rust | reines TypeScript, aber Windows-Binary von Electron muss für Windows gebaut/gepackt werden (nicht aus WSL) | keine                        | kleine Community / zweite Sprache C# / nicht testbar |

**Audio-Sitzung:** Windows trennt Audio-Sitzungen im Lautstärkemixer nach Prozess
([Microsoft: Audio Sessions](https://learn.microsoft.com/en-us/windows/win32/coreaudio/audio-sessions)).
Ob Ton aus WebView2 (Kindprozess `msedgewebview2.exe`) unter dem Namen der Host-App erscheint,
ist nicht dokumentiert. Deshalb spielt die Lobby den Ton **im eigenen App-Prozess** ab
(Windows-API `PlaySoundW` über das von Microsoft gepflegte Rust-Paket `windows-sys`, eingebettete
WAV-Datei, asynchron). Damit gehört die Sitzung sicher zur `agent-lobby.exe`.

**Fenster-Fakten (Tauri-Konfigurationsschema, Branch `dev`):** `alwaysOnTop` (Standard
`false`), `decorations` (Standard `true`), `skipTaskbar` (Standard `false`), `resizable`,
`shadow`. Die Oberfläche läuft unter Windows standardmäßig unter dem Ursprung
`http://tauri.localhost` (`useHttpsScheme` Standard `false`). „Immer im Vordergrund“ wirkt über
normalen und randlosen Vollbild-Fenstern (Discord, Browser); über Spielen im exklusiven
Vollbildmodus kann kein Fenster liegen – das ist eine Windows-Grenze.

### Datenquelle: Claude-Code-Hooks

Quelle: [Hooks-Referenz](https://code.claude.com/docs/en/hooks), installierte Version Claude
Code 2.1.346.

- **Gemeinsame Felder** aller Ereignisse: `session_id`, `transcript_path`, `cwd`,
  `hook_event_name`, teils `permission_mode`, `prompt_id`, `effort`. Dazu `agent_id` und
  `agent_type`, wenn der Hook **innerhalb eines Subagenten** läuft (`agent_type` auch bei
  `--agent`). Hooks aus den Projekteinstellungen laufen auch in Subagenten; Werkzeug-Ereignisse
  tragen dann `agent_id`/`agent_type`.
- **Relevante Ereignisse** und ihre Felder:
  - `SessionStart` (`source`: `startup`, `resume`, `clear`, `compact`, `fork`),
    `SessionEnd` (`reason`; alle `SessionEnd`-Hooks teilen sich 1,5 s).
  - `UserPromptSubmit` (`prompt` – wird **nicht** übernommen).
  - `PreToolUse` / `PostToolUse` / `PostToolUseFailure` (`tool_name`, `tool_input`, …).
    Werkzeug `Agent` hat in `tool_input` die Felder `description` (Kurzbeschreibung),
    `subagent_type`, `prompt`, `model`. Werkzeug `AskUserQuestion` stellt Marc eine Rückfrage.
  - `PermissionRequest` (`tool_name`, `tool_input`): feuert **sofort**, wenn eine Erlaubnis
    nötig ist.
  - `Notification` (`message`, `title`, `notification_type`): u. a. `permission_prompt` (erst
    nach ca. 6 s ohne Tastendruck), `idle_prompt` (60 s nach Antwortende),
    `elicitation_dialog`, `agent_needs_input`.
  - `SubagentStart` (`agent_id`, `agent_type`), `SubagentStop` (zusätzlich
    `agent_transcript_path`, `last_assistant_message` – werden **nicht** übernommen).
  - `Stop` (Antwort fertig), `StopFailure` (`error`: `rate_limit`, `server_error`, …),
    `Interrupt` (`source`, `reason`; `async` wird hier **nicht** beachtet).
- Command-Hooks mit `"async": true` laufen im Hintergrund und blockieren nichts.
- `type: "http"`-Hooks könnten direkt an den Dienst senden, bräuchten dort aber einen
  `POST`-Endpunkt – der Dienst nimmt heute bewusst nur `GET` an (Schutz vor Browser-Angriffen).

## Entscheidung

### 1. Desktop-Laufzeit: Tauri 2, neues Paket `apps/agent-lobby`

- **Oberfläche:** React 19 + Vite + TypeScript wie `apps/agent-dashboard`, mit eigener kleiner
  Zustands- und Anzeige-Logik (getestet mit Vitest). Abhängigkeit `@tauri-apps/api` (Fenster:
  `minimize`, Ziehen).
- **Hülle:** `apps/agent-lobby/src-tauri` (Rust) mit möglichst wenig eigenem Code:
  Fensterkonfiguration in `tauri.conf.json` und genau **ein** eigener Befehl `play_alert`
  (spielt die eingebettete WAV-Datei per `PlaySoundW` asynchron ab). `play_alert` hat keine
  Parameter und ist zusätzlich in Rust gedrosselt: Aufrufe innerhalb von 5 s nach dem letzten
  werden ignoriert (zweite Schicht neben der Drosselung in der Oberfläche, Bedrohungsmodell
  D-3, E-3).
- **Fenster:** `decorations: false`, `alwaysOnTop: true`, `skipTaskbar: false`,
  `resizable: false`, Größe zunächst 480 × 360 (Feinschliff später), Titel „Agenten-Lobby“.
  Ziehfläche mit `data-tauri-drag-region`; ein eigener Knopf „Verstecken“ ruft `minimize()`
  auf (Zurückholen über die Taskleiste). Schließen ebenfalls über die Taskleiste.
- **Capabilities (Allowlist):** genau **eine** Capability-Datei für das Fenster `main`, die
  ausdrücklich über `app.security.capabilities` in `tauri.conf.json` eingetragen wird (sonst
  lädt Tauri alle Dateien in `capabilities/` automatisch). Sie enthält nur
  `core:window:allow-start-dragging`, `core:window:allow-minimize` und `allow-play-alert`.
  Das Recht `allow-play-alert` wird im App-Manifest (per `tauri_build`) definiert. Kein
  `core:default`, kein `remote`, keine Plugins (kein Shell-, Dateisystem-, HTTP-, Opener- oder
  Updater-Plugin; keine `tauri-plugin-*`-Crates, keine `@tauri-apps/plugin-*`-Pakete).
  Bedrohungsmodell E-1.
- **CSP** in `tauri.conf.json`: `default-src 'self'; connect-src http://127.0.0.1:4317;
script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none';
form-action 'none'`.
- **Build:** nur in CI auf `windows-latest` (`tauri build --no-bundle`, kein Installer), plus
  `cargo fmt --check` und `cargo clippy -- -D warnings`. Das Turborepo-`build` des Pakets
  baut lokal nur die Oberfläche (Vite) – `pnpm verify` in WSL braucht kein Rust.
- **Auslieferung:** Die CI auf `main` lädt `agent-lobby.exe` plus SHA-256-Prüfsumme als
  Artefakt hoch. Ein Skript in WSL (`pnpm lobby:install`) lädt mit `gh run download` das Artefakt
  des letzten erfolgreichen `main`-Laufs, prüft die Prüfsumme und kopiert die Datei in einen
  festen Ordner unter `%LOCALAPPDATA%\ClaudeAgents\lobby\`. Die `.sha256` liegt im selben
  Artefakt und schützt deshalb **nur gegen Übertragungsfehler**, nicht gegen einen bösen Build.
  Die Echtheit kommt aus dem Branch-Schutz von `main` (nur geprüfte, freigegebene Änderungen)
  und daraus, dass das Installationsskript den gewählten Lauf per `gh run view --json` erneut
  prüft (`headBranch` = `main`, `event` = `push`, `conclusion` = `success`, festes Repo).
  Bedrohungsmodell E-5. Keine Code-Signatur (privates Werkzeug, von Marc so entschieden); da die
  Datei nicht über einen Browser geladen wird, trägt sie kein „aus dem Internet“-Kennzeichen.

### 2. Datenweg: Hook → Ereignisdatei in WSL → Dashboard-Dienst → Lobby

```text
Claude Code (WSL) ──Hook (async)──▶ ~/.local/state/cc-setup/lobby-events.jsonl
                                              │ liest (Ende der Datei)
                       apps/agent-dashboard (WSL, 127.0.0.1:4317) ── GET /api/lobby
                                              ▲ fragt jede Sekunde ab
                                  agent-lobby.exe (Windows, Tauri)
```

- **Hook-Skript** `.claude/hooks/lobby-event.mjs` (geschützt, nur Node-Bordmittel): liest JSON
  von stdin (höchstens 64 KiB; größere Eingaben, etwa große `Write`-Aufrufe, werden verworfen –
  das Ereignis entfällt, als Rückfall für „braucht Erlaubnis“ dient
  `Notification` `permission_prompt`, das nach etwa 6 s kommt; Bedrohungsmodell D-1), übernimmt **nur** die Felder der Allowlist (siehe Schema),
  kürzt Texte, schreibt **eine** JSON-Zeile (≤ 1 KiB) per Anhängen in
  `${XDG_STATE_HOME:-$HOME/.local/state}/cc-setup/lobby-events.jsonl` (Ordner `0700`, Datei
  `0600`). Ab 1 MiB wird die Datei in `lobby-events.jsonl.1` umbenannt (eine Sicherung). Fehler
  führen nie zum Abbruch von Claude Code: Exit-Code immer 0, keine Ausgabe.
- **Registrierung** in `.claude/settings.json` (geschützt) als Command-Hook mit
  `"async": true` für `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `PreToolUse`,
  `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Notification`, `SubagentStart`,
  `SubagentStop`, `Stop`, `StopFailure`; `Interrupt` synchron mit `"timeout": 5` (dort gilt
  `async` nicht). Die bestehenden Hooks bleiben unverändert.
- **Dashboard-Dienst wird wiederverwendet** (`apps/agent-dashboard`), neuer Endpunkt
  `GET /api/lobby` → `LobbySnapshot`. Er liest bei jeder Anfrage die letzten 256 KiB der
  Ereignisdatei (mit Zwischenspeicher nach Größe/Änderungszeit), validiert jede Zeile mit dem
  Schema aus `packages/shared`, verwirft ungültige Zeilen und berechnet den Zustand mit einer
  reinen Funktion. Die Agentenliste (Avatare, Farben) kommt aus dem vorhandenen
  `.claude/agents`-Parser.
- **Zugriff aus der Lobby (CORS):** Die Lobby läuft unter dem Ursprung
  `http://tauri.localhost`. Nur für `GET /api/lobby` und nur bei genau diesem `Origin` antwortet
  der Dienst mit `Access-Control-Allow-Origin: http://tauri.localhost`; die bestehende
  Host-Prüfung (`127.0.0.1:4317`) bleibt, die `Sec-Fetch-Site`-Prüfung lässt `cross-site` nur
  für diesen Endpunkt und diesen Ursprung zu. Alle anderen Endpunkte bleiben unverändert.
- **Abfrage:** Die Lobby fragt jede Sekunde ab (kein WebSocket/SSE – einfacher, lokal günstig).
  Ist der Dienst nicht erreichbar, zeigt sie „Verbindung zum Dienst fehlt“ und versucht es weiter.
- **Start:** `scripts/agent-dashboard.cmd` bekommt den Schalter `--lobby`: Dienst wie bisher
  prüfen/starten, danach `agent-lobby.exe` aus dem festen Ordner starten statt Edge. Eigene
  Desktop-Verknüpfung „Agenten-Lobby“ über `install-dashboard-shortcuts.ps1`. Kein Autostart.

### 3. Zustände und ihre Herleitung

Ein **Mitglied** der Lobby ist entweder eine Hauptsitzung (Moderator, Schlüssel `session_id`)
oder ein Subagent (Schlüssel `agent_id`). Gleicher Agententyp mehrfach → zwei Mitglieder, in der
Anzeige durchnummeriert („n8n 1“, „n8n 2“).

| Ereignis (Akteur = Subagent bei `agentId`, sonst Hauptsitzung) | Neuer Zustand des Akteurs                      | Kurzbeschreibung                            |
| -------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------- |
| `SessionStart`                                                 | `paused` (wartet auf Marc)                     | „wartet auf dich“                           |
| `UserPromptSubmit`                                             | `thinking`                                     | „denkt nach“                                |
| `PreToolUse`, Werkzeug ≠ `AskUserQuestion`                     | `working`                                      | aus Werkzeugname, feste Tabelle (s. u.)     |
| `PreToolUse`, Werkzeug `AskUserQuestion`                       | `question`                                     | „hat eine Rückfrage“                        |
| `PostToolUse`, `PostToolUseFailure`                            | `thinking`                                     | „denkt nach“                                |
| `PermissionRequest`                                            | `permission`                                   | „braucht Erlaubnis: <Werkzeug-Kategorie>“   |
| `Notification` `permission_prompt`                             | `permission` (falls nicht schon)               | wie oben                                    |
| `Notification` `elicitation_dialog`, `agent_needs_input`       | `question`                                     | „hat eine Rückfrage“                        |
| `SubagentStart`                                                | neues Mitglied, `thinking`                     | `description` des passenden `Agent`-Aufrufs |
| `SubagentStop`                                                 | Mitglied entfernt                              | –                                           |
| `Stop`, `Interrupt`                                            | Hauptsitzung `paused`                          | „wartet auf dich“                           |
| `StopFailure`                                                  | Hauptsitzung `paused`                          | „Fehler: <error>“ (nur Enum-Wert)           |
| `SessionEnd`                                                   | Hauptsitzung und alle ihre Subagenten entfernt | –                                           |

- **Kurzbeschreibung aus Werkzeugnamen** (feste Tabelle, nie Parameter): `Bash`/`PowerShell` →
  „führt Befehl aus“, `Edit`/`Write`/`NotebookEdit` → „schreibt Code“, `Read`/`Grep`/`Glob` →
  „liest Code“, `WebSearch`/`WebFetch` → „recherchiert“, `Agent` → „beauftragt <subagent_type>“,
  `mcp__*` → „nutzt Werkzeug“, sonst „arbeitet“.
- **Zuordnung Auftrag → Subagent:** Bei `PreToolUse` für `Agent` merkt sich der Reducer
  (`subagent_type`, `description`) als offenen Auftrag der Sitzung; das nächste `SubagentStart`
  mit gleichem `agent_type` derselben Sitzung übernimmt die älteste passende Beschreibung.
- **Untätig (grau unten):** jeder Agent aus `.claude/agents`, der gerade kein Mitglied ist;
  der Moderator, wenn keine Hauptsitzung läuft.
- **Ton:** einmal, wenn ein Mitglied **neu** in `permission` oder `question` wechselt
  (Vergleich alter/neuer Snapshot in der Lobby), höchstens einmal je 30 s, nie in Schleife.
  Sichtbarer Hinweis (farbiger Punkt + hervorgehobene Zeile) bleibt, solange der Zustand gilt.

### 4. Verwaiste Zustände

Sitzungen können ohne `SessionEnd`/`SubagentStop` enden (Absturz, Terminal geschlossen).
Deshalb altert jedes Mitglied anhand seines letzten Ereignisses (`lastEventAt`):

- `working`/`thinking` ohne Ereignis seit **30 min** → Mitglied wird entfernt (wird grau).
  30 min, weil ein einzelner langer Befehl (z. B. `pnpm verify`) ohne Zwischenereignis läuft.
- `permission`/`question`/`paused` ohne Ereignis seit **4 h** → entfernt.
- Subagenten einer entfernten Hauptsitzung werden mit entfernt.
- Ereignisse älter als 24 h oder mehr als 1 min in der Zukunft werden ignoriert.
- Die Zeitgrenzen sind Konstanten in `packages/shared` und werden mit fester Uhr getestet.
- Neustart des Dienstes: Der Zustand wird jedes Mal aus dem Dateiende neu berechnet; es gibt
  keinen gespeicherten Zwischenzustand, der veralten könnte.

## Gemeinsame Typen (Vorschlag für `packages/shared`)

Validierung wie in ADR 0002 mit handgeschriebenen Typwächtern (kein neues Paket).

```ts
/** Version des Ereignisformats in der JSONL-Datei; bei inkompatiblen Änderungen erhöhen. */
export const LOBBY_EVENT_VERSION = 1;

export const LOBBY_HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'Notification',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'StopFailure',
  'Interrupt',
] as const;
export type LobbyHookEvent = (typeof LOBBY_HOOK_EVENTS)[number];

/** Eine Zeile der Ereignisdatei (vom Hook geschrieben, vom Dienst validiert). */
export interface LobbyEvent {
  v: typeof LOBBY_EVENT_VERSION;
  /** ISO 8601, Zeit des Hooks */
  ts: string;
  event: LobbyHookEvent;
  /** /^[A-Za-z0-9-]{1,64}$/ */
  sessionId: string;
  /** Nur innerhalb eines Subagenten; /^[A-Za-z0-9_-]{1,64}$/ */
  agentId?: string;
  /** Agentenname, z. B. "backend" oder "plugin:name"; /^[A-Za-z0-9:_-]{1,64}$/ (leer → weglassen) */
  agentType?: string;
  /** Nur Werkzeug-Ereignisse und PermissionRequest; /^[A-Za-z0-9_-]{1,96}$/ */
  tool?: string;
  /** Nur Notification; bekannte notification_type-Werte, sonst weglassen */
  notification?: string;
  /** Nur StopFailure; Enum-Wert von `error` */
  error?: string;
  /** Nur PreToolUse mit tool === "Agent": Auftrag an einen Subagenten */
  task?: {
    /** tool_input.subagent_type, gleiches Format wie agentType */
    agentType: string;
    /** tool_input.description, ohne Steuerzeichen, höchstens 80 Zeichen */
    description: string;
  };
}

/** Prüft eine Zeile (Typ, Größe, Format); ungültig → null. */
export declare function parseLobbyEvent(line: string, now: Date): LobbyEvent | null;

export const LOBBY_SNAPSHOT_VERSION = 1;

export type LobbyState = 'working' | 'thinking' | 'permission' | 'question' | 'paused';

export interface LobbyMember {
  /** Stabil: "session:<sessionId>" oder "agent:<agentId>" */
  key: string;
  role: 'moderator' | 'subagent';
  /** Agentenname aus .claude/agents, für Moderator "moderator" */
  agentName: string;
  /** 1, 2, … bei mehreren Mitgliedern gleichen Namens */
  instance: number;
  state: LobbyState;
  /** Kurzbeschreibung, höchstens 80 Zeichen, nur als Text rendern */
  activity: string;
  /** ISO 8601, seit wann der Zustand gilt */
  since: string;
}

export interface LobbyIdleAgent {
  name: string;
  color?: string;
}

export interface LobbySnapshot {
  version: typeof LOBBY_SNAPSHOT_VERSION;
  generatedAt: string;
  /** Sortiert: permission, question, working, thinking, paused; dann nach since */
  active: LobbyMember[];
  idle: LobbyIdleAgent[];
  /** Wie DashboardSnapshot.errors, Quelle 'activity' */
  errors: SourceError[];
}

export const LOBBY_STALE_ACTIVE_MS = 30 * 60_000;
export const LOBBY_STALE_WAITING_MS = 4 * 60 * 60_000;
export const LOBBY_MAX_EVENT_AGE_MS = 24 * 60 * 60_000;

/** Reine Funktion: Ereignisse (zeitlich sortiert) + Agentenliste + Uhrzeit → Snapshot. */
export declare function buildLobbySnapshot(
  events: readonly LobbyEvent[],
  agents: readonly AgentInfo[],
  now: Date,
): LobbySnapshot;
```

`DataSource` in `dashboard-types.ts` bekommt den Wert `'activity'`. `DashboardSnapshot` bleibt
unverändert (Version 1).

## Alternativen

- **Electron:** reines TypeScript, sicherer Audio-Mixer-Eintrag, aber > 100 MB, eigene
  Chromium-Kopie mit Pflicht-Updates alle paar Wochen, mehr Sicherheitsschalter; Windows-Binary
  ebenfalls nur in Windows-CI sinnvoll zu bauen. Verworfen zugunsten von Tauri – zweitbeste
  Wahl, falls Marc keinen Rust-Anteil will.
- **Edge-App-Fenster weiterverwenden:** kein „immer im Vordergrund“, keine eigene
  Audio-Sitzung. Erfüllt #152 nicht.
- **Neutralinojs, .NET/WPF, PowerShell-Fenster:** kleinere Community bzw. zweite Sprache C#
  bzw. nicht sinnvoll testbar, Ton gehört zu `powershell.exe`. Verworfen.
- **Ton aus der Web-Oberfläche (HTML-Audio in WebView2):** ohne Rust-Code, aber Mixer-Eintrag
  nicht dokumentiert. Verworfen; darf als Rückfall genutzt werden, falls die Prüfung in #160 zeigt,
  dass WebView2-Ton zuverlässig unter „Agenten-Lobby“ erscheint.
- **HTTP-Hooks direkt an den Dienst:** bräuchte einen `POST`-Endpunkt am lokalen Dienst
  (CSRF/DNS-Rebinding-Fläche). Datei + `GET` ist einfacher und sicherer.
- **App auf Windows als Empfänger (WSL sendet an Windows):** im NAT-Modus erreicht WSL
  Windows' `127.0.0.1` nicht; Mirrored-Modus würde Marcs WSL-Konfiguration ändern. Verworfen.
- **App liest `\\wsl.localhost\…\lobby-events.jsonl` direkt:** langsam, Dateiüberwachung über
  die Grenze unzuverlässig, Validierung und Agentenliste doppelt. Verworfen.
- **Transkripte / `meta.json` auswerten oder OpenTelemetry:** siehe ADR 0002 (undokumentiert
  bzw. zu gesprächig). Verworfen.
- **Rust-seitiges Abfragen (Tauri-HTTP-Plugin) statt CORS:** zusätzliches Plugin mit eigener
  Scope-Konfiguration; eine exakt auf einen Ursprung und einen Endpunkt begrenzte CORS-Antwort
  ist einfacher. Verworfen.

## Folgen

- **Neues Framework (Tauri 2) und neue Sprache (Rust, nur `src-tauri`)** – braucht Marcs OK.
  Neue Abhängigkeiten: `@tauri-apps/cli`, `@tauri-apps/api`, Rust-Crates `tauri`,
  `tauri-build`, `windows-sys`; `cargo audit` bzw. Dependabot für Cargo.
- **Geschützte Dateien:** `.claude/settings.json` und `.claude/hooks/lobby-event.mjs`
  (Hook) sowie `.github/workflows/ci.yml` und `.github/dependabot.yml` (Windows-Build, Cargo)
  brauchen Marcs Freigabe.
- **Datenschutz:** Die Ereignisdatei enthält nur Metadaten und die vom Modell geschriebene
  Kurzbeschreibung von Aufträgen (≤ 80 Zeichen). Keine Prompts, Befehle, Pfade, Dateiinhalte,
  Antworten. Sie bleibt in WSL (`0600`), wird nicht ins Repo geschrieben und ist auf 2 MiB
  begrenzt.
- **Sicherheitsrelevant (Bedrohungsmodell vor Umsetzung):** neue Desktop-Laufzeit und
  Capabilities, Hook verarbeitet Daten von Claude Code (auch Text aus dem öffentlichen Repo kann
  über Kurzbeschreibungen einfließen → nur als Text rendern), Lockerung der
  `Sec-Fetch-Site`-Prüfung per CORS für genau einen Endpunkt, Auslieferung einer unsignierten
  `.exe` aus CI-Artefakten (Prüfsumme, nur `main`, nur erfolgreiche Läufe). Details und
  Gegenmaßnahmen im Bedrohungsmodell `docs/threat-models/agent-lobby.md`.
- Die Lobby funktioniert nur, solange WSL und der Dashboard-Dienst laufen; die Verknüpfung
  startet beides wie bisher.
- Browser-Übersicht (#4/#148) bleibt bestehen; Entscheidung über Ablösung nach Betrieb der
  Lobby (eigenes Issue, mit Marc).
- Spätere Stufen (Antworten/Freigeben aus der Lobby, Animationen, Ansichten aus #149) sind
  ausdrücklich nicht Teil dieser ADR und brauchen eigene ADR und Bedrohungsmodell.

## Umsetzung

Reihenfolge (Teil-Issues, siehe #152). #157 und #158 können nach #156 parallel laufen, ebenso
#159 und #160:

1. #156 – Bedrohungsmodell (security)
2. #157 – Ereignisschema und Zustandslogik in `packages/shared` (backend)
3. #158 – Hook-Skript und Registrierung – geschützt, Marcs Freigabe (devops)
4. #159 – Endpunkt `GET /api/lobby` im Dashboard-Dienst (backend)
5. #160 – Lobby-App: Oberfläche und Tauri-Hülle (frontend)
6. #161 – Windows-Build in CI, Cargo-Updates – geschützt, Marcs Freigabe (devops)
7. #162 – Installation und Start per Desktop-Verknüpfung (devops)
