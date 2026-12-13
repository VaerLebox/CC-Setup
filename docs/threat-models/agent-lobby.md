# Bedrohungsmodell: Agenten-Lobby

- Stand: 2026-12-12 (überarbeitet nach Review in PR #164 und Marcs Vorgaben in #152)
- Issue: #156 (Teil von #152)
- Grundlage: ADR `docs/adr/0007-agent-lobby.md`: Tauri-2-App auf Windows, Hook pflegt je
  Mitglied eine Zustandsdatei in einem Ordner in WSL, Dashboard-Dienst liefert `GET /api/lobby` an `127.0.0.1:4317`.
  Dazu Marcs Vorgaben vom 2026-12-12 (#152): **kein Freitext** (Tätigkeit nur als festes Enum
  `LOBBY_ACTIVITIES` / Typ `LobbyActivity` in `packages/shared`), **kein Verlauf** (je Mitglied
  eine Datei mit nur dem aktuellen Zustand, die App speichert nichts), **wenig Leistung im
  Leerlauf**. Der ADR ist daran angepasst (Schema `LobbyMemberRecord`, Dateien werden ersetzt
  statt angehängt).
  Ergänzt `docs/threat-models/agent-dashboard.md`; dessen Gegenmaßnahmen (S-1, S-2, T-4, I-1 …)
  gelten für den Dienst weiter.
- Annahmen: Tauri 2 (Electron nur als Alternative, siehe unten), unsignierte `.exe` aus CI.
- Methode: STRIDE. Schweregrad = Einschätzung **vor** den Gegenmaßnahmen.

## Kurzfassung (für Marc)

Die Lobby zeigt nur an, sie kann nichts auslösen. Die wichtigsten Risiken und was wir tun:

1. **Der Hook sieht alles, was Claude Code tut** (auch Prompts und Befehle). Er schreibt aber
   nur feste Kennwerte (Ereignis, Werkzeugart aus fester Liste, IDs) in eine kleine Datei je Agent und gibt selbst
   nie etwas aus, denn eine Ausgabe könnte bei „braucht Erlaubnis“ als automatische Freigabe gelten.
2. **Kein Text aus fremder Hand:** Es gibt keine Freitexte, nur feste Kategorien wie „schreibt
   Code“; alles andere wird abgewiesen. Es entsteht kein Verlauf, der sich ansammelt.
3. **Die App bekommt fast keine Rechte**: Fenster ziehen, minimieren, Ton abspielen. Kein Zugriff
   auf Dateien, Shell oder Internet; eine strenge Sicherheitsrichtlinie (CSP) sperrt den Rest.
4. **Die `.exe` ist nicht signiert.** Sie kommt nur aus erfolgreichen CI-Läufen auf `main`; das
   Installationsskript prüft Herkunft und Prüfsumme, bevor es sie kopiert.
5. **Programme auf deinem PC** könnten die Zustandsdateien fälschen oder den Port belegen. Das kann
   höchstens falsche Anzeigen oder einen Ton erzeugen (gedrosselt), keine Aktion.
6. **Dauerbetrieb:** Im Leerlauf zeichnet die App nichts neu und braucht praktisch keine CPU.

## Systemüberblick und Vertrauensgrenzen

```text
 Windows (Benutzer Marc)                     | WSL2 (Ubuntu, Benutzer marc)
 agent-lobby.exe (Tauri, WebView2)           |  Claude Code ──stdin JSON──▶ lobby-event.mjs (Hook)
   Oberfläche http://tauri.localhost         |                                 │ Datei je Mitglied ersetzen
   │ GET /api/lobby (CORS, jede Sekunde)     |                                 ▼
   └────────────────────────────────────────▶|  agent-dashboard 127.0.0.1:4317 ◀─ Zustandsordner (0700, Dateien 0600)
   play_alert (IPC, einziger eigener Befehl) |
 %LOCALAPPDATA%\ClaudeAgents\lobby\ ◀── pnpm lobby:install ◀── gh run download ◀── GitHub Actions (main)
```

- **TB1 Claude Code ↔ Hook:** Hook-Eingabe enthält Prompts, `tool_input`, Pfade und vom Modell
  geschriebene Texte (beeinflussbar durch fremde Issues/PRs); nichts davon darf durch.
- **TB2 Zustandsordner ↔ Hook/Dienst:** jeder Prozess unter Marcs Konto (WSL und Windows über
  `\\wsl.localhost`) kann die Dateien schreiben; der Dienst liest sie, der Hook nur beim Aufräumen.
- **TB3 Lobby ↔ Dienst:** HTTP über die WSL-Localhost-Weiterleitung; andere lokale Programme
  und Webseiten in Edge erreichen denselben Port.
- **TB4 Oberfläche ↔ Rust-Hülle:** IPC-Befehle, begrenzt durch Capabilities.
- **TB5 CI ↔ Marcs PC:** Binärdatei aus GitHub-Artefakten, ohne Signatur.

## Werte und Angreifer

Werte: Freigabe-Entscheidungen von Claude Code (Hook darf sie nie beeinflussen); Prompts,
Befehle, Pfade, Geheimnisse in Hook-Eingaben; Integrität der Anzeige (Marc reagiert auf
„braucht Erlaubnis“); Marcs Windows-Rechner (die `.exe` läuft mit seinen Rechten); Rechenleistung (Dauerbetrieb).

| Angreifer                                                  | Fähigkeiten                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **A1 Bösartige Webseite** in Edge                          | Anfragen an `127.0.0.1:4317`, DNS-Rebinding, `*.localhost`-Namen                                  |
| **A2 Fremder mit Issue/PR** im öffentlichen Repo           | Beeinflusst über das Modell Werkzeugwahl und Texte; Texte erreichen die Lobby nie (T-3)           |
| **A3 Gerät im Heimnetz**                                   | Netzwerkzugriff auf die IP des PCs                                                                |
| **A4 Anderer lokaler Prozess** (WSL/Windows, Marcs Konto)  | Dateien schreiben, Port belegen, andere WebView2-/Tauri-App mit Ursprung `http://tauri.localhost` |
| **A5 Lieferkette** (Crate, npm-Paket, Action, CI-Artefakt) | Code im Build oder in der ausgelieferten `.exe`                                                   |

Außerhalb des Modells: A4 mit vollen Rechten als Marc kann ohnehin alles; die Lobby darf die Lage
nur nicht verschlechtern.

## Angriffsflächen

1. Hook-Eingabe auf stdin (JSON von Claude Code, alle 13 Ereignisse), Hook-Ausgabe und Exit-Code.
2. Zustandsordner in WSL, je Mitglied eine Datei (Hook ersetzt und löscht sie, Dienst liest sie).
3. `GET /api/lobby` im Dashboard-Dienst inkl. CORS-Ausnahme für `http://tauri.localhost`.
4. Lobby-Oberfläche in WebView2 (Antwortvalidierung, Anzeige von Namen und Kategorien, Ton).
5. Rust-Hülle: `tauri.conf.json`, Capabilities, IPC-Befehl `play_alert`.
6. Lieferweg: CI-Build, Artefakt, `pnpm lobby:install`, Startpfad `--lobby`.
7. Abhängigkeiten: Tauri-Crates, `windows-sys`, `@tauri-apps/api`, `@tauri-apps/cli`, Actions.

## Bedrohungen und Gegenmaßnahmen

Kennungen werden in den Akzeptanzkriterien der Teil-Issues referenziert.

### Spoofing (Vortäuschen)

| ID  | Bedrohung                                                                                                                                                       | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                               | Issue      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S-1 | DNS-Rebinding / fremde Webseite (A1) liest `/api/lobby` per CORS.                                                                                               | hoch    | Host-Prüfung `127.0.0.1:4317` bleibt vor jeder CORS-Logik; CORS-Header nur bei `GET /api/lobby` **und** `Origin` exakt `http://tauri.localhost` (kein Präfix-/Suffix-Vergleich, nicht `null`, nicht `https://…`); `Vary: Origin`; jeder andere `Origin` + `cross-site`/`same-site` → `403`; kein `Access-Control-Allow-Credentials`, kein `*`; `OPTIONS` bleibt `405`. Tests je Fall. | #159       |
| S-2 | Andere lokale App mit Ursprung `http://tauri.localhost` (A4: andere Tauri-App, lokaler Webserver auf Port 80 für `tauri.localhost` in Edge) liest den Snapshot. | niedrig | Restrisiko akzeptiert: Origin ist keine Authentisierung; A4 kann den Port auch direkt abfragen. Snapshot enthält nur Agentennamen, Zustände und Enum-Kategorien (I-1). Bei Antworten aus der App (Ausblick) reicht das nicht.                                                                                                                                                         | –          |
| S-3 | Port 4317 auf Windows von fremdem Programm belegt (A4): Lobby zeigt gefälschte Zustände, löst Ton aus.                                                          | niedrig | Lobby validiert die Antwort streng (T-4), Ton gedrosselt (D-3); Start per `--lobby` startet die `.exe` erst, wenn `/api/snapshot` gültig antwortet (wie S-3 des Dashboards). Restrisiko akzeptiert.                                                                                                                                                                                   | #160, #162 |
| S-4 | Gefälschte Zustandsdateien (A4) erzeugen Phantom-Agenten oder falsches „braucht Erlaubnis“.                                                                     | mittel  | Dateien `0600`, Ordner `0700` (T-2); Alterung entfernt Phantome (D-2); Anzeige hat keine Wirkung außer Ton (D-3); Restrisiko akzeptiert, da A4 Marcs Rechte hat.                                                                                                                                                                                                                      | #158, #159 |

### Tampering (Manipulation)

| ID  | Bedrohung                                                                                                                                                                                               | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Issue            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| T-1 | **Hook-Ausgabe beeinflusst Claude Code:** stdout bei `PermissionRequest`/`PreToolUse` kann als Entscheidung (`allow`) gelten, bei `SessionStart`/`UserPromptSubmit` als Kontext; Exit-Code 2 blockiert. | hoch    | Hook schreibt **nie** auf stdout/stderr und endet immer mit Exit 0 – auch bei Ausnahmen (globaler `try/catch` + `process.on('uncaughtException')`); Test für jedes der 13 Ereignisse und für Fehlerfälle prüft leeres stdout/stderr und Exit 0. Eigener Hook-Eintrag; `guard.mjs`/`format.mjs` byte-gleich (Test vergleicht ihre Einträge in `settings.json`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | #158             |
| T-2 | Hook schreibt an falsche Stelle: Symlink statt Datei/Ordner, relatives oder fremdes `XDG_STATE_HOME`, Pfad aus Eingabefeldern; halb geschriebene Datei.                                                 | hoch    | Ordner nur aus `XDG_STATE_HOME` (nur absolut, sonst ignorieren) bzw. `HOME`; nie aus `cwd`, `session_id` o. ä.; ohne `HOME` → nichts tun. Ordner `0700`, per `lstat` geprüft (echter Ordner, eigener Benutzer). Ersetzen atomar: Temp-Datei im selben Ordner mit `O_WRONLY\|O_CREAT\|O_EXCL\|O_NOFOLLOW`, Modus `0600`, dann `rename`; bei Fehler Temp-Datei löschen. Pfadauflösung als gemeinsame Funktion für Hook und Dienst. Tests: Symlink als Datei/Ordner, relatives `XDG_STATE_HOME`, keine Temp-Reste.                                                                                                                                                                                                                                                                                                                                             | #158, #159       |
| T-3 | **Freitext/Injektion über Hook-Felder** (A2/A4): vom Modell geschriebene Texte (`description`, Prompts), Steuer-/Bidi-Zeichen, beliebige MCP-`tool_name`.                                               | hoch    | **Kein Freitext:** Tätigkeit nur als Schlüssel aus `LOBBY_ACTIVITIES` (festes `as const`-Array in `packages/shared`, ASCII `^[a-z-]{1,32}$`), abgeleitet über feste Tabellen (`deriveLobbyActivity`) aus Ereignis, Werkzeugart, Agententyp; die Zustandsdatei enthält nur Enum-Felder (`event`, `tool` aus `LOBBY_TOOLS`, `commandKind`, `notification`, `error`) und IDs/Namen. Strikte Prüfung in Hook, `parseLobbyMemberRecord` und Lobby: `typeof === 'string'` und exakter Treffer per `includes` (kein `obj[value]`, kein `in`, keine Groß-/Kleinschreibung, kein Trimmen); unbekannt → Eintrag verworfen. `tool` nur als Nachschlage-Schlüssel (`Map`), nie im Snapshot. IDs/Namen gegen ADR-Muster. Tests: `__proto__`, `constructor`, `toString`, `Writes-Code`, Wert mit Leerzeichen, Zahl, Objekt; `mcp__x__<script>` erscheint nie im Snapshot. | #157, #158, #160 |
| T-4 | **XSS / Anzeige-Manipulation in der Lobby** über `agentName`, `activity`, `color` (A4/S-3).                                                                                                             | hoch    | Nur Text rendern (kein `dangerouslySetInnerHTML`/`innerHTML`, ESLint-Regel); Antwort validieren: `version`, Zustände und `activity` nur aus Enum (T-3), Anzeigetext nur aus fester Zuordnung Schlüssel → deutscher Text in der App; Namen nach Muster, höchstens 50 `active`/50 `idle`, Antwort > 64 KiB verwerfen; ungültig → Fehlerzustand. Farbe/Avatar nur über feste Zuordnung (nie in `style`, `src` oder URL). Keine Links.                                                                                                                                                                                                                                                                                                                                                                                                                          | #160             |
| T-5 | Manipulierte Zustandsdateien (A4): riesig, kaputtes JSON, Symlink, fremde Felder; Dienst und Hook (beim Aufräumen) lesen sie.                                                                           | mittel  | Beide öffnen mit `O_RDONLY\|O_NOFOLLOW`, `fstat` auf demselben Handle: nur reguläre Datei bis 1 KiB, sonst verwerfen; jede Datei einzeln streng validiert, ungültige verworfen. Hook: ungültige Datei beim Aufräumen überspringen, nie Ausgabe (T-1). Dienst: Fehler als `SourceError` ohne Pfad.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | #158, #159       |

### Repudiation (Abstreiten)

| ID  | Bedrohung                                                          | Schwere | Gegenmaßnahme                                                                              | Issue      |
| --- | ------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------ | ---------- |
| R-1 | Lobby ist nur lesend; die Zustandsdateien sind kein Prüfprotokoll. | niedrig | Nur `GET`; UI ohne Aktionen außer Ziehen/Minimieren. Dateien nicht als Nachweis verwenden. | #159, #160 |

### Information Disclosure (Preisgabe)

| ID  | Bedrohung                                                                     | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Issue      |
| --- | ----------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| I-1 | Hook übernimmt Prompts, Befehle, Pfade, Dateiinhalte, Antworten, Fehlertexte. | hoch    | Allowlist; Test mit Eingaben, die in **jedem** nicht erlaubten Feld (`prompt`, `tool_input.*`, also auch `tool_input.description` und `tool_input.command` (daraus nur `commandKind`), `message`, `title`, `last_assistant_message`, `*_transcript_path`, `cwd`, `error_details`) einen Marker enthalten: Marker fehlt in den Dateien. Da nur Enum-Werte und IDs gespeichert werden (T-3), entfällt das frühere Restrisiko „Modell schreibt Pfad/Geheimnis in die Kurzbeschreibung“. | #158       |
| I-2 | Dienst erreichbar aus dem Heimnetz (A3).                                      | hoch    | Unverändert I-1 des Dashboards (`127.0.0.1` fest, keine Portproxy-/Firewall-Regel); Lobby fragt nur `http://127.0.0.1:4317` ab (Konstante, nicht konfigurierbar).                                                                                                                                                                                                                                                                                                                    | #159, #160 |
| I-3 | Fehlertexte verraten Pfade (`/home/<benutzer>/…`).                            | niedrig | `SourceError` nur aus festem Meldungskatalog; Test: kein `/home`, kein `XDG` im Snapshot.                                                                                                                                                                                                                                                                                                                                                                                            | #159       |
| I-4 | **Verlauf** verrät, wann woran gearbeitet wurde.                              | niedrig | Genau eine Datei mit einem Eintrag je Mitglied (ersetzen statt anhängen, keine Sicherungsdatei); `SubagentStop`/`SessionEnd` löschen die Datei, Reste > 24 h löscht der Hook bei `SessionStart`. Test: 1 000 Ereignisse einer Sitzung → eine Datei. App nutzt kein `localStorage`/`sessionStorage`/`IndexedDB` (ESLint-Regel `no-restricted-globals`).                                                                                                                               | #158, #160 |

### Denial of Service (Überlastung)

| ID  | Bedrohung                                                                                                                                | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Issue            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D-1 | Hook blockiert Claude Code (hängendes stdin, langsame Platte; `Interrupt` ist synchron mit 5 s).                                         | mittel  | Eigener Zeitgeber im Hook: nach 1 s ohne Ende von stdin → Exit 0 ohne Schreiben; stdin-Limit 64 KiB, danach Lesen abbrechen. Test mit offenem stdin. Hinweis: große `Write`-Eingaben überschreiten 64 KiB → Ereignis fällt weg; `Notification permission_prompt` bleibt als Rückfall für den Ton (Test in #157).                                                                                                                                                                                                                                                                                                                                                              | #157, #158       |
| D-2 | Phantom-Mitglieder (A4) oder verlorene Updates (zwei Hooks desselben Mitglieds ersetzen dessen Datei gleichzeitig) füllen Ordner und UI. | mittel  | Je Datei ≤ 1 KiB; Dienst prüft höchstens 200 Dateinamen (`LOBBY_MAX_SCANNED`, alphabetisch gewählt, parallele `lstat`; 500 sequentielle `lstat` dauerten auf dem Windows-Runner rund 5 s, das Aufräumen nach 24 h hält den Ordner klein) und liest höchstens 50 Dateien (`LOBBY_MAX_RECORDS`), Rest verworfen + `SourceError`; Alterung (30 min/4 h) blendet beim Lesen aus, der Hook löscht Dateien > 24 h. Verlorene Updates nur als Anzeigefehler akzeptiert; Test: parallele Hook-Aufrufe erzeugen nie eine ungültige Datei; 500 Dateien → nur Namen aus den ersten 200 geprüft, höchstens 50 Mitglieder, deterministisch begrenzte Arbeit plus grobe Obergrenze von 2 s. | #157, #158, #159 |
| D-3 | **Ton in Schleife** (UI-Fehler, gefälschte Zustände, Verbindungsabbrüche).                                                               | mittel  | `needsAttention`: nur neuer Wechsel nach `permission`/`question`, höchstens 1 Ton je 30 s; Neuverbindung setzt den Zeitstempel nicht zurück. Zweite Schicht in Rust: `play_alert` ohne Parameter ignoriert Aufrufe < 5 s nach dem letzten (`AtomicU64`). Tests für beide.                                                                                                                                                                                                                                                                                                                                                                                                     | #160             |
| D-4 | **Dauerlast im Leerlauf** (Abfrage jede Sekunde, Neuzeichnen, Animationen) bremst den PC.                                                | mittel  | Dienst: Dateien aus Zwischenspeicher, solange die Änderungszeit des Ordners gleich ist (nur `stat`). App: Zustand nur setzen, wenn sich der Inhalt ohne `generatedAt` geändert hat (Test: gleiche Antwort → kein Rendern); keine CSS-Animationen/Transitions, kein `requestAnimationFrame`. Messkriterium in #160 festlegen und dokumentieren (Richtwert: Ø CPU ≤ 0,5 % über 60 s Leerlauf, Arbeitsspeicher aller App-Prozesse ≤ 150 MB).                                                                                                                                                                                                                                     | #159, #160       |

### Elevation of Privilege (Rechteausweitung)

| ID  | Bedrohung                                                                                                                                                                                          | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Issue      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| E-1 | **Zu weite Tauri-Rechte:** `core:default`, Shell/FS/HTTP/Opener-Plugin, weitere Dateien in `capabilities/` (werden sonst automatisch geladen), `remote`-URLs mit IPC-Zugriff.                      | hoch    | Genau eine Capability für Fenster `main` mit genau `core:window:allow-start-dragging`, `core:window:allow-minimize`, `allow-play-alert` und `allow-fetch-lobby` (App-Manifest per `tauri_build`); `invoke_handler` registriert nur `play_alert` und `fetch_lobby` (ADR 0007, Umsetzung in #160); kein `remote`; `app.security.capabilities` listet sie explizit; `withGlobalTauri: false`; keine `tauri-plugin-*`-Crates und keine `@tauri-apps/plugin-*`-Pakete. Vitest prüft Konfiguration, Ordnerinhalt, `Cargo.toml` und `package.json`. | #160       |
| E-2 | **CSP ausgehebelt / fremder Inhalt mit IPC:** `frontendDist` als URL, `dangerousDisableAssetCspModification`, Navigation auf fremde Seiten, Devtools im Release.                                   | hoch    | CSP exakt wie ADR (Test; `connect-src ipc: http://ipc.localhost`, die Webview ruft keine URL auf); `frontendDist` relativer Pfad; `dangerousDisableAssetCspModification` und `useHttpsScheme` nicht gesetzt (Origin bleibt `http://tauri.localhost`, passend zu S-1); Cargo-Feature `devtools` aus; kein `window.open`, keine Formulare.                                                                                                                                                                                                     | #160       |
| E-3 | `play_alert` als Einfallstor (Pfad-/Datei-Parameter, Panik).                                                                                                                                       | mittel  | Keine Parameter; nur per `include_bytes!` eingebettete WAV, `SND_MEMORY\|SND_ASYNC\|SND_NODEFAULT`; kein `unwrap()` im Befehl (Clippy `-D warnings`).                                                                                                                                                                                                                                                                                                                                                                                        | #160       |
| E-4 | **Lieferkette (A5):** kompromittiertes Crate/npm-Paket/Action, Cache-Vergiftung.                                                                                                                   | hoch    | `Cargo.lock` committet, `cargo build --locked`; `cargo audit` mit gepinnter Version, Befunde brechen den Job; Actions per Commit-SHA, Rust-Version per `rust-toolchain.toml` fest; Dependabot für `cargo` und `github-actions`; npm über `pnpm-lock.yaml`, `pnpm audit` ohne neue Befunde (`@tauri-apps/cli` 2.13.0 hat keine Install-Skripte, geprüft per `npm view`); keine Secrets im Job, `permissions: contents: read`, `persist-credentials: false`; Artefakt-Build nur auf `push` nach `main`.                                        | #160, #161 |
| E-5 | **Unsignierte `.exe` ausgetauscht** (Artefakt aus PR-/Fork-Lauf, anderes Repo, Übertragung). Die `.sha256` im selben Artefakt schützt nur gegen Übertragungsfehler, nicht gegen einen bösen Build. | hoch    | `lobby:install` wählt den Lauf per `gh run list --workflow ci.yml --branch main --event push --status success` im festen Repo (aus `gh repo view`, nicht aus Eingaben), prüft `headBranch`, `event`, `conclusion` erneut aus `gh run view --json`; prüft `.sha256`; lädt in ein frisches Temp-Verzeichnis, kopiert nur `agent-lobby.exe`; legt `version.txt` mit Lauf-ID und Commit-SHA ab. Echtheit stützt sich auf Branch-Schutz + Reviews von `main` (Restrisiko akzeptiert, siehe unten).                                                | #161, #162 |
| E-6 | Start-Skript startet falsche `.exe` (PATH-Suche, Leerzeichen im Pfad, Arbeitsordner).                                                                                                              | mittel  | `--lobby` startet nur den vollständigen, gequoteten Pfad `%LOCALAPPDATA%\ClaudeAgents\lobby\agent-lobby.exe`, nie über PATH; fehlt sie → Hinweis, kein Download. Test (statisch) auf den Aufruf.                                                                                                                                                                                                                                                                                                                                             | #162       |

## Restrisiken

- **Unsignierte Binärdatei:** Ohne Signatur prüft Windows die Herkunft nicht; Defender/SmartScreen
  kann warnen. Da die Datei per `gh` aus WSL kopiert wird, trägt sie kein „aus dem Internet“-
  Kennzeichen. Wer `%LOCALAPPDATA%` beschreiben kann (A4), kann sie ersetzen oder DLLs daneben
  legen – hat dann aber ohnehin Marcs Rechte. Später möglich: GitHub-Artefakt-Attestierung
  (`actions/attest-build-provenance` + `gh attestation verify`); für private Repos nicht in
  jedem Plan verfügbar, daher jetzt nicht Pflicht.
- **WebView2:** Sicherheitsupdates kommen über Windows („Evergreen“); kein eigener Handlungsbedarf.
  Eigene Cache-Dateien von WebView2 enthalten keine Lobby-Daten (`Cache-Control: no-store`).
- **Verlorene Updates** bei gleichzeitigen Hooks: kurz falscher Zustand, die Alterung korrigiert ihn.

## Ergänzung: Alarm-Merkdatei, Hintergrund-Aufgaben und Grabsteine (#213, ADR 0009)

Neue Eingaben des Hooks, alle nur gegen feste Muster geprüft und **nie gespeichert**:

| Eingabe                             | Genutzt für                     | Grenzen                                                                    |
| ----------------------------------- | ------------------------------- | -------------------------------------------------------------------------- |
| `background_tasks` (nur bei `Stop`) | `waitingOn` (`agents`/`checks`) | höchstens 50 Einträge, nur `type` und die ersten 300 Zeichen von `command` |
| `description`, `agent_type` (Tasks) | nichts                          | werden nicht gelesen                                                       |

Neue Dateien im Zustandsordner (gleiche Schutzmaßnahmen wie bisher: Ordner `0700`, Dateien `0600`,
höchstens 1 KiB, atomar ersetzt, Dienst begrenzt auf 50 Dateien und 24 h):

- `needs-user-<sessionId>.json` entfällt seit #243 (siehe Abschnitt „Fragen-Board“).
- `gone-<agentId>.json`: Grabstein, nur IDs und feste Kennwerte. Erst schreiben, dann
  `agent-<id>.json` löschen; spätere Ereignisse des Agenten legen keine Agentendatei mehr an.
  Grabsteine älter als 10 min werden bei `SubagentStop` und `Stop` samt Agentendatei gelöscht,
  damit sie die Grenze von 50 Dateien nicht verdrängen; `SessionEnd` löscht die der Sitzung.

Bedrohungen und Gegenmaßnahmen (Tests in `.claude/hooks/lobby-event.test.mjs`):

| ID  | Bedrohung                                                                                  | Gegenmaßnahme                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| T-6 | Riesige oder verschachtelte `background_tasks`, sehr lange `command` (ReDoS, Absturz).     | Nur Array, höchstens 50 Einträge, `command` auf 300 Zeichen gekürzt, Regex ohne Verschachtelung (linear); jeder Fehler endet in Exit 0 (T-1). |
| T-7 | Befehls- oder Prompt-Text landet in Dateien (I-1).                                         | Es werden nur Ergebnisse (`waitingOn`, Markerart) und geprüfte IDs geschrieben; Test mit Geheimnis in `command`, `description`, `agent_type`. |
| T-8 | Pfadzeichen in `session_id`/`agent_id` führen zu fremden Dateinamen.                       | IDs werden wie bisher gegen feste Muster geprüft, sonst entfällt das Ereignis; Dateinamen nur aus geprüften IDs.                              |
| D-5 | Geister durch Hook-Aufrufe in beliebiger Reihenfolge (`PostToolUse` nach `SubagentStop`).  | Grabstein vor dem Löschen; Hook legt für Agenten mit Grabstein keine Datei an; die Ableitung ignoriert sie ebenfalls (#212).                  |
| D-6 | Grabsteine und Board-Dateien füllen die 50-Dateien-Grenze und verdrängen echte Mitglieder. | Aufräumen nach 10 min (`LOBBY_GONE_MARKER_MS`), 24-h-Alterung bei `SessionStart` für alle Dateimuster, `SessionEnd` löscht je Sitzung.        |
| S-5 | Gefälschte Board-Datei (A4) erzeugt Dauer-Alarm.                                           | Wie S-4: Dateirechte, strenge Validierung im Dienst, Alarm erlischt nach 4 h; ohnehin nur Anzeige und Ton (gedrosselt, D-3).                  |

### Bekannte Grenzen und Rückfallverhalten

- **Prüf-Befehle:** Erkannt werden `gh pr checks … --watch` und `gh run watch` am Anfang des Befehls
  oder nach `&&`/`;`, nach `trimStart` und mit optionalem `timeout <n> `-Präfix. Nicht erkannt
  werden z. B. Subshells, `env X=1 gh …`, `watch gh …`, Pipes oder Befehle nach `||`. Folge: Alarm
  statt „wartet auf GitHub-Prüfungen“, also zu laut, nie zu leise.
- **Verspätete Hook-Aufrufe** nach mehr als 10 min (nach dem Aufräumen des Grabsteins) könnten
  eine Agentendatei neu anlegen; sie altert nach 30 min aus. Praktisch unerreichbar, da async-Hooks
  nach Sekunden eintreffen.

## Ergänzung: Fragen-Board statt Merkdatei (#243, ADR 0009 Nachtrag)

Der Alarm „wartet auf dich“ kommt nicht mehr aus Vermutungen des Hooks. Entfallen sind die Merkdatei
`needs-user-<sessionId>.json`, die Fragezeichen-Erkennung (`last_assistant_message`) und die
Präfixliste automatischer Eingaben (`prompt`); der Hook liest diese Felder nicht mehr, und damit
entfällt die Fläche für T-7 (Texte in Dateien) bei diesen Feldern.

Neue Datei `board-<sessionId>.json` im Zustandsordner. Sie wird **nicht vom Hook**, sondern vom
Kommando `scripts/lobby-board.mjs` geschrieben (Aufrufer: der Moderator in seiner Bash-Umgebung):

- Inhalt: `v`, `sessionId`, `entries` (höchstens 5 mit `id` `^[A-Za-z0-9_-]{1,24}$`, `text` 1 bis 60
  Zeichen aus Buchstaben, Ziffern, Leerzeichen und `. , : ; ! ? ( ) / ' " + _ # -`, `ts`); höchstens
  1 KiB, Ordner `0700`, Datei `0600`, atomar ersetzt (O_EXCL, O_NOFOLLOW, rename).
- Die Sitzungs-ID kommt nur aus `CLAUDE_CODE_SESSION_ID` und wird gegen `^[A-Za-z0-9-]{1,64}$`
  geprüft, nie aus Argumenten; Dateinamen entstehen nur aus geprüften IDs.
- Der Dienst liest die Datei wie alle anderen (kein Symlink, höchstens 1 KiB, reguläre Datei) und
  prüft sie streng mit `parseLobbyBoard`. In den Snapshot gelangen nur die IDs (`questionIds`),
  nie der Text.
- `needsUser` gilt, solange die Sitzung mindestens einen Eintrag hat, der höchstens
  `LOBBY_STALE_WAITING_MS` (4 h) alt ist. `SessionEnd` löscht die Datei, 24-h-Alterung bei
  `SessionStart` räumt Reste auf.
- Ton nur, wenn eine ID neu im Snapshot erscheint (Vergleich mit dem vorigen Snapshot, nach
  Neustart der Lobby kein Ton für Bekanntes).

| ID   | Bedrohung                                                                          | Gegenmaßnahme                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| T-9  | Ungültige oder bösartige ID/Text (Pfadzeichen, Steuerzeichen, riesig) im Kommando. | Feste Muster und Längen, Ablehnung mit fester Meldung ohne Pfade; Test in `scripts/lobby-board.test.mjs`; Dienst prüft erneut (`parseLobbyBoard`). |
| T-10 | Beschädigte, zu große oder unlesbare Board-Datei verbirgt eine offene Frage.       | Fail-visible: Der Dienst zeigt den Alarm mit Ersatz-ID `unreadable` und meldet einen festen Fehlertext; `add`/`clear` ersetzen die Datei.          |
| S-6  | Fremde oder gefälschte Board-Datei (A4) erzeugt Dauer-Alarm oder Dauer-Ton.        | Wie S-5: Dateirechte, strenge Validierung, Symlinks und Nicht-Dateien werden ignoriert, Alarm erlischt nach 4 h, Ton gedrosselt (D-3).             |
| D-7  | Vergessene Einträge halten den Alarm dauerhaft.                                    | 4-h-Grenze je Eintrag, `SessionEnd` räumt auf, höchstens 5 Einträge und 1 KiB je Sitzung.                                                          |

Bekannte Grenzen: Der Alarm hängt davon ab, dass der Moderator Fragen auf das Board legt und wieder
herunternimmt (Regel in `.claude/agents/moderator.md`, Vorschlag im PR #243); vergisst er `add`,
gibt es keinen Alarm für Fragen. Erlaubnis-Abfragen (`permission_prompt`, `elicitation_dialog`,
`agent_needs_input`) alarmieren unverändert direkt über ihren Zustand. Das Board gehört zur Sitzung
des Moderators; Unter-Agenten haben dieselbe Sitzungs-ID und könnten es theoretisch ebenfalls
schreiben (gleicher Benutzer, kein Vertrauensbruch).

## Ergänzung: 5-Stunden-Nutzung per Statuszeile (#224, ADR 0010)

Neue Eingabe von außen: das JSON, das Claude Code der Statuszeile auf stdin gibt, und die Datei
`usage-5h.json` im Lobby-Ordner. Vom stdin werden **nur** `rate_limits.five_hour.used_percentage`
und `.resets_at` gelesen; alles andere (Pfade, Modell, Sitzungs-ID) wird weder gespeichert noch
ausgegeben. Die Datei enthält nur `v`, `fiveHourPercent`, `resetsAt` (Rechte `0600`, Ordner `0700`,
höchstens 1 KiB). Tests in `.claude/hooks/lobby-statusline.test.mjs` und
`packages/shared/src/lobby-statusline.test.ts`.

| ID   | Bedrohung                                                                                 | Gegenmaßnahme                                                                                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T-9  | Steuerzeichen oder ANSI aus stdin gelangen ins Terminal (Terminal-Injektion).             | Ausgabe nur aus den zwei geprüften Zahlen (`5h 23 %` oder `5h –`), nie aus Texten der Eingabe; Test mit ANSI/Zeilenumbruch in anderen Feldern.                  |
| D-7  | Riesiges oder hängendes stdin blockiert die Statuszeile; viele Schreibvorgänge.           | Höchstens 64 KiB, Abbruch nach 1 s ohne Schreiben, Exit 0; Schreiben nur bei geändertem Inhalt, damit der Ordner-Cache des Dienstes nicht ständig geleert wird. |
| T-10 | Unplausible Werte (Prozent außerhalb 0–100, Reset in der Vergangenheit oder weit voraus). | Gleiche Grenzen im Skript und in `parseLobbyUsage`; ungültig heißt: nichts schreiben, vorhandene Datei bleibt, der Dienst verwirft Veraltetes selbst.           |
| T-11 | Symlink statt `usage-5h.json` leitet das Schreiben auf eine fremde Datei um.              | Temp-Datei mit `O_EXCL`/`O_NOFOLLOW`, dann `rename` (ersetzt den Link, folgt ihm nie); Lesen mit `O_NOFOLLOW`; Test, dass das Ziel unverändert bleibt.          |
| D-8  | Abbruch mitten im Schreiben (Claude Code bricht laufende Statuszeile ab).                 | Höchstens eine `.tmp-`-Datei bleibt; die 24-h-Alterung in `lobby-event.mjs` räumt sie auf (`TEMP_FILE`).                                                        |
| T-12 | Pfad aus Eingabefeldern bestimmt den Zielordner.                                          | Ordner nur aus `XDG_STATE_HOME`/`HOME` (absolut), wie beim Hook; fehlt beides, wird nicht geschrieben, die Ausgabe bleibt.                                      |

Restrisiko: Wer Schreibrechte im Lobby-Ordner hat, kann einen falschen Wert einsetzen (wie S-4);
Folge ist nur eine falsche Zahl in der Anzeige, die nach `resetsAt` verschwindet.

## Prüfung im Review

Der Security-Agent prüft jeden PR zu #157–#162 gegen die Kennungen oben. Ein PR, der eine als
„hoch“ eingestufte Gegenmaßnahme seines Issues nicht umsetzt oder nicht testet, ist blockierend.

## Alternative Electron (falls kein Rust gewünscht)

Zusätzlich nötig: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; Preload
gibt nur `minimize()` und `playAlert()` frei; `setWindowOpenHandler` → `deny`, `will-navigate`
blockieren; Fuses `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`,
`EnableNodeCliInspectArguments` aus; Electron-Update innerhalb der 3 gepflegten Hauptversionen
als Pflichtaufgabe (Dependabot). Größere, ebenfalls unsignierte `.exe`. Übrige Punkte gelten gleich.

## Ausblick: Antworten/Freigeben aus der App (nicht Teil dieser Stufe)

Das wäre die gefährlichste Erweiterung: Eine Freigabe aus der App entspricht einer Erlaubnis für
beliebige Befehle. Mindestanforderungen für das eigene ADR und Bedrohungsmodell: Schreibweg nur
aus der Rust-Hülle (nicht per CORS aus der Oberfläche), Authentisierung pro Start mit
Zufallsgeheimnis statt Origin-Prüfung (S-2 reicht nicht), Anzeige des vollständigen Befehls vor der
Freigabe, Bindung jeder Antwort an genau eine offene Anfrage (Einmal-ID, Ablaufzeit, kein
Wiederholen), keine Freigaben durch Hook-Ausgabe ohne diese Prüfung, Protokoll jeder Antwort.
