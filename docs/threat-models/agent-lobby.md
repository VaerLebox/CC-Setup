# Bedrohungsmodell: Agenten-Lobby

- Stand: 2026-12-12
- Issue: #156 (Teil von #152)
- Grundlage: ADR `docs/adr/0007-agent-lobby.md` (Draft-PR #163): Tauri-2-App auf Windows,
  Hook schreibt Ereignisdatei in WSL, Dashboard-Dienst liefert `GET /api/lobby` an `127.0.0.1:4317`.
  Ergänzt `docs/threat-models/agent-dashboard.md`; dessen Gegenmaßnahmen (S-1, S-2, T-4, I-1 …)
  gelten für den Dienst weiter.
- Annahmen: Tauri 2 (Electron nur als Alternative, siehe unten), unsignierte `.exe` aus CI, der
  Hook speichert höchstens eine 80 Zeichen lange Kurzbeschreibung, nie Prompts, Befehle,
  Pfade oder Dateiinhalte.
- Methode: STRIDE. Schweregrad = Einschätzung **vor** den Gegenmaßnahmen.

## Kurzfassung (für Marc)

Die Lobby zeigt nur an, sie kann nichts auslösen. Die wichtigsten Risiken und was wir tun:

1. **Der Hook sieht alles, was Claude Code tut** (auch Prompts und Befehle). Er schreibt aber
   nur eine feste Liste harmloser Felder in die Datei und gibt selbst nie etwas aus, denn eine
   Ausgabe könnte bei „braucht Erlaubnis“ als automatische Freigabe gelten.
2. **Texte in der Lobby können von Fremden stammen** (Issues im öffentlichen Repo fließen in
   Kurzbeschreibungen ein). Sie werden gekürzt, gereinigt und nur als Text angezeigt.
3. **Die App bekommt fast keine Rechte**: Fenster ziehen, minimieren, Ton abspielen. Kein Zugriff
   auf Dateien, Shell oder Internet; eine strenge Sicherheitsrichtlinie (CSP) sperrt den Rest.
4. **Die `.exe` ist nicht signiert.** Sie kommt nur aus erfolgreichen CI-Läufen auf `main`; das
   Installationsskript prüft Herkunft und Prüfsumme, bevor es sie kopiert.
5. **Programme auf deinem PC** könnten die Ereignisdatei fälschen oder den Port belegen. Das kann
   höchstens falsche Anzeigen oder einen Ton erzeugen (gedrosselt), keine Aktion.

## Systemüberblick und Vertrauensgrenzen

```text
 Windows (Benutzer Marc)                     | WSL2 (Ubuntu, Benutzer marc)
 agent-lobby.exe (Tauri, WebView2)           |  Claude Code ──stdin JSON──▶ lobby-event.mjs (Hook)
   Oberfläche http://tauri.localhost         |                                 │ eine Zeile anhängen
   │ GET /api/lobby (CORS, jede Sekunde)     |                                 ▼
   └────────────────────────────────────────▶|  agent-dashboard 127.0.0.1:4317 ◀─ lobby-events.jsonl (0600)
   play_alert (IPC, einziger eigener Befehl) |
 %LOCALAPPDATA%\ClaudeAgents\lobby\ ◀── pnpm lobby:install ◀── gh run download ◀── GitHub Actions (main)
```

- **TB1 Claude Code ↔ Hook:** Hook-Eingabe enthält Prompts, `tool_input`, Pfade; `description`
  schreibt das Modell, beeinflussbar durch fremde Texte (Prompt-Injection aus Issues/PRs).
- **TB2 Ereignisdatei ↔ Dienst:** jeder Prozess unter Marcs Konto (WSL und Windows über
  `\\wsl.localhost`) kann die Datei schreiben.
- **TB3 Lobby ↔ Dienst:** HTTP über die WSL-Localhost-Weiterleitung; andere lokale Programme
  und Webseiten in Edge erreichen denselben Port.
- **TB4 Oberfläche ↔ Rust-Hülle:** IPC-Befehle, begrenzt durch Capabilities.
- **TB5 CI ↔ Marcs PC:** Binärdatei aus GitHub-Artefakten, ohne Signatur.

## Werte und Angreifer

Werte: Freigabe-Entscheidungen von Claude Code (Hook darf sie nie beeinflussen); Prompts,
Befehle, Pfade, Geheimnisse in Hook-Eingaben; Integrität der Anzeige (Marc reagiert auf
„braucht Erlaubnis“); Marcs Windows-Rechner (die `.exe` läuft mit seinen Rechten).

| Angreifer                                                  | Fähigkeiten                                                                                     |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **A1 Bösartige Webseite** in Edge                          | Anfragen an `127.0.0.1:4317`, DNS-Rebinding, `*.localhost`-Namen                                |
| **A2 Fremder mit Issue/PR** im öffentlichen Repo           | Text, der über das Modell in `Agent`-Kurzbeschreibungen landet                                  |
| **A3 Gerät im Heimnetz**                                   | Netzwerkzugriff auf die IP des PCs                                                              |
| **A4 Anderer lokaler Prozess** (WSL/Windows, Marcs Konto)  | Datei schreiben, Port belegen, andere WebView2-/Tauri-App mit Ursprung `http://tauri.localhost` |
| **A5 Lieferkette** (Crate, npm-Paket, Action, CI-Artefakt) | Code im Build oder in der ausgelieferten `.exe`                                                 |

Außerhalb des Modells: A4 mit vollen Rechten als Marc kann ohnehin alles; die Lobby darf die Lage
nur nicht verschlechtern.

## Bedrohungen und Gegenmaßnahmen

Kennungen werden in den Akzeptanzkriterien der Teil-Issues referenziert.

### Spoofing (Vortäuschen)

| ID  | Bedrohung                                                                                                                                                       | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                               | Issue      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| S-1 | DNS-Rebinding / fremde Webseite (A1) liest `/api/lobby` per CORS.                                                                                               | hoch    | Host-Prüfung `127.0.0.1:4317` bleibt vor jeder CORS-Logik; CORS-Header nur bei `GET /api/lobby` **und** `Origin` exakt `http://tauri.localhost` (kein Präfix-/Suffix-Vergleich, nicht `null`, nicht `https://…`); `Vary: Origin`; jeder andere `Origin` + `cross-site`/`same-site` → `403`; kein `Access-Control-Allow-Credentials`, kein `*`; `OPTIONS` bleibt `405`. Tests je Fall. | #159       |
| S-2 | Andere lokale App mit Ursprung `http://tauri.localhost` (A4: andere Tauri-App, lokaler Webserver auf Port 80 für `tauri.localhost` in Edge) liest den Snapshot. | niedrig | Restrisiko akzeptiert: Origin ist keine Authentisierung; A4 kann den Port auch direkt abfragen. Snapshot enthält nur Agentennamen, Zustände, Kurztexte (I-1). Bei Antworten aus der App (Ausblick) reicht das nicht.                                                                                                                                                                  | –          |
| S-3 | Port 4317 auf Windows von fremdem Programm belegt (A4): Lobby zeigt gefälschte Zustände, löst Ton aus.                                                          | niedrig | Lobby validiert die Antwort streng (T-4), Ton gedrosselt (D-3); Start per `--lobby` startet die `.exe` erst, wenn `/api/snapshot` gültig antwortet (wie S-3 des Dashboards). Restrisiko akzeptiert.                                                                                                                                                                                   | #160, #162 |
| S-4 | Gefälschte Ereigniszeilen (A4) erzeugen Phantom-Agenten oder falsches „braucht Erlaubnis“.                                                                      | mittel  | Datei `0600`, Ordner `0700` (T-2); Anzeige hat keine Wirkung außer Ton (D-3); Restrisiko akzeptiert, da A4 Marcs Rechte hat.                                                                                                                                                                                                                                                          | #158, #159 |

### Tampering (Manipulation)

| ID  | Bedrohung                                                                                                                                                                                               | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                        | Issue      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| T-1 | **Hook-Ausgabe beeinflusst Claude Code:** stdout bei `PermissionRequest`/`PreToolUse` kann als Entscheidung (`allow`) gelten, bei `SessionStart`/`UserPromptSubmit` als Kontext; Exit-Code 2 blockiert. | hoch    | Hook schreibt **nie** auf stdout/stderr und endet immer mit Exit 0 – auch bei Ausnahmen (globaler `try/catch` + `process.on('uncaughtException')`); Test für jedes der 13 Ereignisse und für Fehlerfälle prüft leeres stdout/stderr und Exit 0. Eigener Hook-Eintrag; `guard.mjs`/`format.mjs` byte-gleich (Test vergleicht ihre Einträge in `settings.json`).                                                                                                 | #158       |
| T-2 | Hook schreibt an falsche Stelle: Symlink statt Datei/Ordner, relatives oder fremdes `XDG_STATE_HOME`, Pfad aus Eingabefeldern.                                                                          | hoch    | Pfad nur aus `XDG_STATE_HOME` (nur absolut, sonst ignorieren) bzw. `HOME`; nie aus `cwd`, `session_id` o. ä.; ohne `HOME` → nichts tun. Ordner anlegen mit `0700`, per `lstat` prüfen: echter Ordner, gehört dem Benutzer. Datei öffnen mit `O_WRONLY\|O_APPEND\|O_CREAT\|O_NOFOLLOW`, Modus `0600`; Symlink → nichts schreiben. Pfadauflösung als gemeinsame Funktion für Hook und Dienst (gleiche Regeln). Tests mit Symlink und relativem `XDG_STATE_HOME`. | #158, #159 |
| T-3 | **Injektion über Hook-Felder** (A2/A4): Zeilenumbrüche erzeugen zusätzliche Zeilen, Steuer-/Bidi-Zeichen verschleiern Text, `tool_name` von MCP-Servern beliebig.                                       | hoch    | Zeile nur per `JSON.stringify` eines neu gebauten Objekts (Allowlist); IDs/Namen gegen ADR-Muster, ungültig → Feld weglassen bzw. Ereignis verwerfen; `description`: C0/C1, Bidi (`U+200E/F`, `U+202A–202E`, `U+2066–2069`), Zero-Width und `U+2028/2029` entfernen, Leerraum zusammenfassen, auf 80 **Codepoints** kürzen (keine halben Surrogate). Gleiche Regeln in `parseLobbyEvent` (zweite Prüfung). Gemeinsame Beispielzeilen inkl. Angriffsfällen.     | #157, #158 |
| T-4 | **XSS / Anzeige-Manipulation in der Lobby** über `activity`, `agentName`, `color` (A2/A4/S-3).                                                                                                          | hoch    | Nur Text rendern (kein `dangerouslySetInnerHTML`/`innerHTML`, ESLint-Regel); Antwort validieren: `version`, Zustände nur aus Enum, `activity` ≤ 80, Namen nach Muster, höchstens 50 `active`/50 `idle`, Antwort > 256 KiB verwerfen; ungültig → „Verbindung zum Dienst fehlt“-artiger Fehlerzustand. Farbe/Avatar nur über feste Zuordnungstabelle (nie in `style`, `src` oder URL). Keine Links, keine `<a href>`.                                            | #160       |
| T-5 | Manipulierte Ereignisdatei (A4): riesig, kaputte Zeilen, Symlink, abgeschnittene erste Zeile.                                                                                                           | mittel  | Dienst öffnet mit `O_RDONLY\|O_NOFOLLOW`, `fstat` auf demselben Handle: nur reguläre Datei; liest nur die letzten 256 KiB, verwirft die erste (evtl. abgeschnittene) Zeile im Fenster, jede Zeile über `parseLobbyEvent`; Fehler als `SourceError` ohne Pfad.                                                                                                                                                                                                  | #159       |

### Repudiation (Abstreiten)

| ID  | Bedrohung                                                       | Schwere | Gegenmaßnahme                                                                            | Issue      |
| --- | --------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------- | ---------- |
| R-1 | Lobby ist nur lesend; die Ereignisdatei ist kein Prüfprotokoll. | niedrig | Nur `GET`; UI ohne Aktionen außer Ziehen/Minimieren. Datei nicht als Nachweis verwenden. | #159, #160 |

### Information Disclosure (Preisgabe)

| ID  | Bedrohung                                                        | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                          | Issue      |
| --- | ---------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| I-1 | Hook übernimmt Prompts, Befehle, Pfade, Dateiinhalte, Antworten. | hoch    | Allowlist wie ADR; Test mit Eingaben, die in **jedem** nicht erlaubten Feld (`prompt`, `tool_input.*` außer `Agent.description/subagent_type`, `message`, `title`, `last_assistant_message`, `*_transcript_path`, `cwd`, `error_details`) einen Marker enthalten: Marker fehlt in der Zeile. Restrisiko: das Modell schreibt selbst einen Pfad/Geheimnis in `description` – akzeptiert, bleibt lokal und `0600`. | #158       |
| I-2 | Dienst erreichbar aus dem Heimnetz (A3).                         | hoch    | Unverändert I-1 des Dashboards (`127.0.0.1` fest, keine Portproxy-/Firewall-Regel); Lobby fragt nur `http://127.0.0.1:4317` ab (Konstante, nicht konfigurierbar).                                                                                                                                                                                                                                                | #159, #160 |
| I-3 | Fehlertexte verraten Pfade (`/home/<benutzer>/…`).               | niedrig | `SourceError` nur aus festem Meldungskatalog; Test: kein `/home`, kein `XDG` im Snapshot.                                                                                                                                                                                                                                                                                                                        | #159       |

### Denial of Service (Überlastung)

| ID  | Bedrohung                                                                                        | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                          | Issue            |
| --- | ------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D-1 | Hook blockiert Claude Code (hängendes stdin, langsame Platte; `Interrupt` ist synchron mit 5 s). | mittel  | Eigener Zeitgeber im Hook: nach 1 s ohne Ende von stdin → Exit 0 ohne Schreiben; stdin-Limit 64 KiB, danach Lesen abbrechen. Test mit offenem stdin. Hinweis: große `Write`-Eingaben überschreiten 64 KiB → Ereignis fällt weg; `Notification permission_prompt` bleibt als Rückfall für den Ton (Test in #157). | #157, #158       |
| D-2 | Datei wächst unbegrenzt / viele Phantom-Mitglieder (A4) überlasten Dienst und UI.                | mittel  | Rotation ab 1 MiB (eine Sicherung, gesamt ≤ 2 MiB); Reducer begrenzt offene `Agent`-Aufträge je Sitzung (≤ 20) und Mitglieder (≤ 50, Rest verworfen + `SourceError`); Test mit 10 000 Zeilen / 500 Sitzungen < 100 ms.                                                                                           | #157, #158, #159 |
| D-3 | **Ton in Schleife** (UI-Fehler, gefälschte Zustände, Verbindungsabbrüche).                       | mittel  | `needsAttention`: nur neuer Wechsel nach `permission`/`question`, höchstens 1 Ton je 30 s; Neuverbindung setzt den Zeitstempel nicht zurück. Zweite Schicht in Rust: `play_alert` ohne Parameter ignoriert Aufrufe < 5 s nach dem letzten (`AtomicU64`). Tests für beide.                                        | #160             |

### Elevation of Privilege (Rechteausweitung)

| ID  | Bedrohung                                                                                                                                                                                          | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Issue      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| E-1 | **Zu weite Tauri-Rechte:** `core:default`, Shell/FS/HTTP/Opener-Plugin, weitere Dateien in `capabilities/` (werden sonst automatisch geladen), `remote`-URLs mit IPC-Zugriff.                      | hoch    | Genau eine Capability für Fenster `main` mit genau `core:window:allow-start-dragging`, `core:window:allow-minimize` und `allow-play-alert` (App-Manifest per `tauri_build`); `invoke_handler` registriert nur `play_alert`; kein `remote`; `app.security.capabilities` listet sie explizit; `withGlobalTauri: false`; keine `tauri-plugin-*`-Crates und keine `@tauri-apps/plugin-*`-Pakete. Vitest prüft Konfiguration, Ordnerinhalt, `Cargo.toml` und `package.json`.                               | #160       |
| E-2 | **CSP ausgehebelt / fremder Inhalt mit IPC:** `frontendDist` als URL, `dangerousDisableAssetCspModification`, Navigation auf fremde Seiten, Devtools im Release.                                   | hoch    | CSP exakt wie ADR (Test); `frontendDist` relativer Pfad; `dangerousDisableAssetCspModification` und `useHttpsScheme` nicht gesetzt (Origin bleibt `http://tauri.localhost`, passend zu S-1); Cargo-Feature `devtools` aus; kein `window.open`, keine Formulare.                                                                                                                                                                                                                                       | #160       |
| E-3 | `play_alert` als Einfallstor (Pfad-/Datei-Parameter, Panik).                                                                                                                                       | mittel  | Keine Parameter; nur per `include_bytes!` eingebettete WAV, `SND_MEMORY\|SND_ASYNC\|SND_NODEFAULT`; kein `unwrap()` im Befehl (Clippy `-D warnings`).                                                                                                                                                                                                                                                                                                                                                 | #160       |
| E-4 | **Lieferkette (A5):** kompromittiertes Crate/npm-Paket/Action, Cache-Vergiftung.                                                                                                                   | hoch    | `Cargo.lock` committet, `cargo build --locked`; `cargo audit` mit gepinnter Version, Befunde brechen den Job; Actions per Commit-SHA, Rust-Version per `rust-toolchain.toml` fest; Dependabot für `cargo` und `github-actions`; npm über `pnpm-lock.yaml`, `pnpm audit` ohne neue Befunde (`@tauri-apps/cli` 2.13.0 hat keine Install-Skripte, geprüft per `npm view`); keine Secrets im Job, `permissions: contents: read`, `persist-credentials: false`; Artefakt-Build nur auf `push` nach `main`. | #160, #161 |
| E-5 | **Unsignierte `.exe` ausgetauscht** (Artefakt aus PR-/Fork-Lauf, anderes Repo, Übertragung). Die `.sha256` im selben Artefakt schützt nur gegen Übertragungsfehler, nicht gegen einen bösen Build. | hoch    | `lobby:install` wählt den Lauf per `gh run list --workflow ci.yml --branch main --event push --status success` im festen Repo (aus `gh repo view`, nicht aus Eingaben), prüft `headBranch`, `event`, `conclusion` erneut aus `gh run view --json`; prüft `.sha256`; lädt in ein frisches Temp-Verzeichnis, kopiert nur `agent-lobby.exe`; legt `version.txt` mit Lauf-ID und Commit-SHA ab. Echtheit stützt sich auf Branch-Schutz + Reviews von `main` (Restrisiko akzeptiert, siehe unten).         | #161, #162 |
| E-6 | Start-Skript startet falsche `.exe` (PATH-Suche, Leerzeichen im Pfad, Arbeitsordner).                                                                                                              | mittel  | `--lobby` startet nur den vollständigen, gequoteten Pfad `%LOCALAPPDATA%\ClaudeAgents\lobby\agent-lobby.exe`, nie über PATH; fehlt sie → Hinweis, kein Download. Test (statisch) auf den Aufruf.                                                                                                                                                                                                                                                                                                      | #162       |

## Restrisiken

- **Unsignierte Binärdatei:** Ohne Signatur prüft Windows die Herkunft nicht; Defender/SmartScreen
  kann warnen. Da die Datei per `gh` aus WSL kopiert wird, trägt sie kein „aus dem Internet“-
  Kennzeichen. Wer `%LOCALAPPDATA%` beschreiben kann (A4), kann sie ersetzen oder DLLs daneben
  legen – hat dann aber ohnehin Marcs Rechte. Später möglich: GitHub-Artefakt-Attestierung
  (`actions/attest-build-provenance` + `gh attestation verify`); für private Repos nicht in
  jedem Plan verfügbar, daher jetzt nicht Pflicht.
- **WebView2:** Sicherheitsupdates kommen über Windows („Evergreen“); kein eigener Handlungsbedarf.
- **Kurzbeschreibungen** stammen vom Modell und können fremden Text enthalten (T-3/T-4 begrenzen
  die Wirkung auf Anzeige).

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
