# Bedrohungsmodell: Agenten-Dashboard

- Stand: 2026-12-07 (überarbeitet nach Review in PR #14)
- Issue: #8 (Teil von #4)
- Grundlage: ADR `docs/adr/0002-agent-dashboard.md` (Edge-App-Fenster + lokale Web-Oberfläche
  mit React/Vite + nur lesender Sammeldienst in WSL an `127.0.0.1`, Start per
  Desktop-Verknüpfung, kein Autostart)
- Methode: STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service,
  Elevation of Privilege)

## Kurzfassung (für Marc)

Das Dashboard ist eine kleine Webseite, die nur auf deinem PC erreichbar ist und nur anzeigt.
Die größten Risiken und was wir dagegen tun:

1. **Fremde Webseiten im Browser** könnten versuchen, den lokalen Dienst anzusprechen
   (Trick „DNS-Rebinding“). Dagegen prüft der Dienst bei jeder Anfrage, unter welcher Adresse
   er angesprochen wurde, und antwortet nur, wenn er als `127.0.0.1:<port>` angesprochen wird
   (nie `localhost`).
2. **Fremde Texte aus GitHub** (Issue- und PR-Titel, solange das Repo öffentlich ist) könnten
   Schadcode enthalten. Sie werden geprüft, gekürzt und immer nur als reiner Text angezeigt;
   eine strenge Sicherheitsrichtlinie (CSP) verbietet fremde Skripte zusätzlich.
3. **Dein GitHub-Login** wird vom Dienst benutzt, aber nie gelesen, gespeichert oder angezeigt.
   `gh` darf nur mit einer festen Liste von reinen Lesebefehlen aufgerufen werden.
4. **Die Startdatei** führt den Code aus, der gerade im Repo liegt. Deshalb installiert sie
   nichts selbst, warnt, wenn nicht `main` ausgecheckt ist, und Änderungen daran prüft der
   Security-Agent.

Das Modell gilt für das **öffentliche** und für ein später **privates** Repo (siehe
„Öffentlich vs. privat“).

## Systemüberblick und Vertrauensgrenzen

```text
 Windows                                   | WSL2 (Ubuntu, Benutzer marc)
                                           |
 Desktop-Verknüpfung --(wsl.exe)-----------+--> pnpm dashboard --> Sammeldienst (node:http)
                                           |                       bindet 127.0.0.1:<port>
 Edge --app=http://127.0.0.1:<port>        |                         |   |
   |  (Profil von Marc, andere Tabs!)      |                         |   +--> .claude/agents/*.md
   +--GET /, /assets/*, /api/snapshot -----+--> (WSL-Localhost-       |        (Repo-Arbeitskopie)
                                           |     Weiterleitung)       +--> gh issue/pr list
 andere Windows-Prozesse / Webseiten ----->|                               (gh-Login, HTTPS)
                                           |                                   |
 Heimnetz (Handy, Fremdgerät) -- X --------+                               GitHub (öffentlich:
                                                                           Titel von Fremden)
```

Vertrauensgrenzen:

- **TB1 Browser ↔ Dienst:** Jede Webseite in Edge kann Anfragen an `127.0.0.1` (und andere
  lokale Adressen) auslösen.
- **TB2 GitHub ↔ Dienst:** Titel, Labels, Branchnamen und URLs kommen von GitHub; im
  öffentlichen Repo können Fremde sie bestimmen (Issues, Fork-PRs).
- **TB3 Dateisystem ↔ Dienst:** `.claude/agents/*.md` und die statischen Dateien liegen in der
  Arbeitskopie, die Agenten auf beliebige Branches umstellen können.
- **TB4 Dienst ↔ `gh`:** Unterprozess mit Marcs GitHub-Login (Token mit Schreibrechten).
- **TB5 Windows ↔ WSL:** Startdatei und Verknüpfung führen Code in WSL aus.

## Werte

| Wert                                                 | Warum schützenswert                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| GitHub-Login von `gh` (Token mit `repo`-Rechten)     | Erlaubt Schreiben ins Repo, Mergen, Löschen; Diebstahl = Übernahme des Projekts      |
| Lokale Dateien in WSL (Repo, `~/.config/gh`, `.env`) | Enthalten Geheimnisse und Code; dürfen nicht über den Dienst lesbar werden           |
| Transkripte unter `~/.claude/projects/`              | Vollständige Gespräche und Befehlsausgaben; das Dashboard liest sie **nicht**        |
| Inhalte des Snapshots                                | Bei öffentlichem Repo unkritisch, bei privatem Repo vertraulich (Titel, Branchnamen) |
| Integrität der Anzeige                               | Marc trifft Entscheidungen anhand der Ampeln und Zuordnungen                         |
| Rechner von Marc (Windows + WSL)                     | Startdatei und Dienst laufen mit seinen Rechten                                      |

## Angreifer

| Angreifer                                               | Fähigkeiten                                                                                        |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **A1 Bösartige Webseite** in Edge                       | JavaScript im Browser, kann Anfragen an `127.0.0.1` senden, eigene DNS-Namen steuern (Rebinding)   |
| **A2 Fremder mit Issue/PR** im öffentlichen Repo        | Bestimmt Titel, Branchnamen von Fork-PRs, Labels nur mit Rechten; kein Zugriff auf den PC          |
| **A3 Gerät im Heimnetz** (Handy, Gast, IoT)             | Netzwerkzugriff auf die IP des PCs                                                                 |
| **A4 Anderer lokaler Prozess** (Windows oder WSL)       | Kann Ports auf `127.0.0.1` ansprechen, eigenen Port belegen, Dateien des Benutzers lesen/schreiben |
| **A5 Kompromittierte Abhängigkeit / bösartiger Branch** | Code in `node_modules` oder in einer ausgecheckten, ungeprüften Änderung                           |

Außerhalb des Modells: ein Angreifer mit vollen Rechten als Marc (A4 mit Schreibrechten auf
`~/.config/gh`) hat ohnehin schon den Token; das Dashboard darf die Lage nur nicht verschlechtern.

## Angriffsflächen

1. HTTP-Server des Sammeldienstes (`GET /`, statische Dateien, `GET /api/snapshot`).
2. Ausgabe von `gh` (JSON von GitHub, Fehlermeldungen auf stderr, Exit-Codes).
3. Dateien `.claude/agents/*.md` und der Ordner mit dem Oberflächen-Build.
4. Oberfläche im Browser (Darstellung fremder Texte und Links).
5. Startpfad: `scripts/agent-dashboard.cmd`, `pnpm dashboard`, Edge-Startparameter, Port.
6. Abhängigkeiten der Oberfläche (`react`, `react-dom`, `vite`, `@vitejs/plugin-react`).
7. Phase 2: Aktivitäts-Hook und Datei `~/.local/state/cc-setup/agent-activity.jsonl`.

## Bedrohungen und Gegenmaßnahmen

Schweregrad = Einschätzung **vor** den Gegenmaßnahmen. #10 ist der HTTP-Server, #16 der
`gh`-Aufrufer mit Cache und Snapshot-Zusammenbau (aus #10 abgespalten). Die Kennungen (z. B. `S-1`) werden in
den Akzeptanzkriterien der Teil-Issues referenziert.

### Spoofing (Vortäuschen)

| ID  | Bedrohung                                                                                                                                          | Schwere | Gegenmaßnahme                                                                                                                                                                                                                                                                                | Issue    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| S-1 | **DNS-Rebinding** (A1): `evil.example` zeigt erst auf den Angreifer, dann auf `127.0.0.1`; die Seite liest `/api/snapshot` als „gleiche Herkunft“. | hoch    | `Host`-Header exakt gegen `127.0.0.1:<port>` prüfen (ADR 0002, Entscheidung 4: überall `127.0.0.1`, nie `localhost`); jeder andere Wert – auch `localhost:<port>` – und fehlender `Host` → `403`.                                                                                            | #10      |
| S-2 | Fremde Webseite (A1) bettet die Oberfläche ein oder ruft die API quer über Herkunftsgrenzen auf.                                                   | mittel  | Keine CORS-Header; `frame-ancestors 'none'`; für `/api/*` zusätzlich: ist `Sec-Fetch-Site` gesetzt und nicht `same-origin`/`none` → `403`.                                                                                                                                                   | #10      |
| S-3 | **Port-Besetzung** (A4): ein anderer Prozess belegt den Port zuerst; die Verknüpfung öffnet dessen Seite (Phishing im vertrauten Fenster).         | niedrig | Bei belegtem Port bricht der Dienst mit klarer Meldung ab (kein Ausweichen auf anderen Port/Interface). Die Startdatei öffnet das Fenster nur, wenn `/api/snapshot` ein gültiges `DashboardSnapshot` mit passender `version` liefert. Restrisiko akzeptiert (A4 hätte ohnehin Marcs Rechte). | #10, #12 |
| S-4 | Fork-PR (A2) mit Branchname `feat/9-…` erscheint fälschlich beim Agenten von Issue #9.                                                             | niedrig | PRs aus Forks (`gh`-Feld `isCrossRepository: true`) landen immer in „Ohne Agent“. **Erweitert die `--json`-Feldliste von `gh pr list` aus ADR 0002 um `isCrossRepository`**; dieses Modell hat dort Vorrang. Zuordnung nur über exakt passende `agent:<name>`-Labels bekannter Agenten.      | #9, #16  |

### Tampering (Manipulation)

| ID  | Bedrohung                                                                                                                                                                                  | Schwere | Gegenmaßnahme                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Issue             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| T-1 | **XSS über Titel** (A2): `<img src=x onerror=…>` oder `javascript:`-Link in Issue-/PR-Daten.                                                                                               | hoch    | Titel nur als Text rendern (kein `dangerouslySetInnerHTML`, kein `innerHTML`, per ESLint verboten). URL mit `new URL()` prüfen: `https:`, Host genau `github.com`, ohne Benutzer/Passwort, Pfad genau `/<owner>/<repo>/(issues\|pull)/<nummer>` mit derselben Nummer, wobei `<owner>/<repo>` ohne Rücksicht auf Groß-/Kleinschreibung mit dem Repo-Namen aus `gh repo view` (T-5) verglichen wird, der Rest des Pfads exakt; sonst Eintrag verwerfen. Strenge CSP als zweite Schicht.                                                                         | #9, #10, #11, #16 |
| T-2 | **Irreführende Titel** (A2): Steuerzeichen, Bidi-Overrides (`U+202E`), sehr lange Titel verschleiern oder sprengen die Anzeige.                                                            | mittel  | Parser entfernt C0/C1-Steuerzeichen und Bidi-Steuerzeichen (`U+200E`, `U+200F`, `U+202A`–`U+202E`, `U+2066`–`U+2069`), dann Kürzung auf 300 Zeichen.                                                                                                                                                                                                                                                                                                                                                                                                          | #9                |
| T-3 | **CSS-/Attribut-Injektion** über Frontmatter-Felder (`color`, `model`) aus einer manipulierten Agentendatei (A5, ungeprüfter Branch).                                                      | mittel  | `color` nur aus fester Liste (`red`, `blue`, `green`, `yellow`, `purple`, `orange`, `pink`, `cyan`), sonst weglassen; `model` nur `^[a-z0-9.-]{1,40}$`. Die Oberfläche bildet `color` über eine feste Zuordnung auf CSS-Klassen ab, nie direkt in `style`.                                                                                                                                                                                                                                                                                                    | #9, #11           |
| T-4 | **Path Traversal** bei statischen Dateien (A1/A4): `/../../.config/gh/hosts.yml`, `%2e%2e%2f`, `..%5c`, Nullbyte, Symlink im Build-Ordner.                                                 | hoch    | Pfad einmal dekodieren (Fehler → `400`), `\0` und `\` ablehnen, mit `path.resolve` auflösen und prüfen, dass das Ergebnis mit `<build-ordner> + path.sep` beginnt; `lstat`: nur reguläre Dateien, keine Symlinks; nur erlaubte Endungen (`.html`, `.js`, `.css`, `.svg`, `.png`, `.ico`, `.woff2`) mit festem `Content-Type`; sonst `404`.                                                                                                                                                                                                                    | #10               |
| T-5 | **Befehlsinjektion in `gh`** (A2): Repo-Name, Branchname oder andere Daten landen in einer Shell oder als Argument im Aufruf.                                                              | hoch    | `execFile` ohne Shell; **alle** Argumente sind Konstanten aus einer Positivliste (`issue list`, `pr list`, `repo view --json nameWithOwner`) – der Aufrufer lehnt alles andere ab. Kein `--repo`/`-R`: `gh` ermittelt das Repo aus dem Arbeitsordner (`cwd` = fester Repo-Pfad, siehe T-7). Der Repo-Name aus `gh repo view --json nameWithOwner` wird mit `^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$` geprüft (sonst `SourceError`) und nur für die Link-Prüfung (T-1) genutzt, nie als Argument. Daten aus GitHub werden nie zu Argumenten.                | #16               |
| T-6 | **Ungeprüfter Code beim Start** (A5): Startdatei/`pnpm dashboard` bauen und starten, was gerade ausgecheckt ist (z. B. ein Agenten-Branch), oder installieren Pakete mit Install-Skripten. | mittel  | Start führt **kein** `pnpm install` aus (fehlen Abhängigkeiten → Meldung mit Befehl). Repo-Pfad wird nicht aus dem Arbeitsordner oder von außen übernommen: Die Startdatei leitet ihn aus ihrem eigenen Ort ab (`%~dp0`) oder liest ihn aus einer lokalen, nicht committeten Einstellung; kein fest codierter persönlicher Pfad (z. B. `/home/<benutzer>/…`) in committeten Dateien. `pnpm dashboard` warnt sichtbar, wenn nicht `main` ausgecheckt ist. Änderungen an `scripts/agent-dashboard.cmd` und am Dashboard-Startpfad bekommen ein Security-Review. | #12               |
| T-7 | Manipulierte Agentendateien (A5): riesige Dateien, Symlink auf `~/.config/gh/hosts.yml`, fremde Dateinamen.                                                                                | mittel  | Nur `<repo>/.claude/agents/`, Repo-Wurzel aus fester Konfiguration (nicht aus der Anfrage); Dateinamen `^[a-z][a-z0-9-]{0,39}\.md$`; `lstat` statt `stat`, keine Symlinks; je höchstens 64 KB; höchstens 50 Dateien; Inhalt nur über `parseAgentFrontmatter`.                                                                                                                                                                                                                                                                                                 | #16               |

### Repudiation (Abstreiten)

| ID  | Bedrohung                                                                          | Schwere | Gegenmaßnahme                                                                                                                                                                                               | Issue         |
| --- | ---------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| R-1 | Dashboard ist nur lesend; es gibt keine Aktionen, die abgestritten werden könnten. | niedrig | Nur lesend bleibt Pflicht (nur `GET`, keine Buttons/Formulare mit Wirkung). Der Dienst protokolliert Start (Adresse, Port), Stopp und Quell-Fehler als Kategorie – ohne Header, Tokens, Pfade, Rohausgaben. | #10, #11, #16 |

### Information Disclosure (Preisgabe)

| ID  | Bedrohung                                                                                                                  | Schwere | Gegenmaßnahme                                                                                                                                                                                                                                                                                                                                            | Issue    |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| I-1 | **Erreichbarkeit aus dem Heimnetz** (A3) durch Bindung an `0.0.0.0`, Port-Weiterleitung oder Firewall-Regel.               | hoch    | Bindung fest auf `127.0.0.1`, nicht konfigurierbar (keine `HOST`-Variable); Test prüft `server.address().address === '127.0.0.1'`. Keine `netsh interface portproxy`-Regel, keine Firewall-Regel, keine Änderung an `.wslconfig`. Die WSL-Localhost-Weiterleitung macht den Dienst nur auf Windows-`127.0.0.1` erreichbar.                               | #10, #12 |
| I-2 | **Token-Leck** über Fehlermeldungen, Logs oder Snapshot (stderr von `gh`, Umgebungsvariablen wie `GH_TOKEN`, Stacktraces). | hoch    | `SourceError.message` nur aus einem festen deutschen Meldungskatalog (z. B. „GitHub nicht erreichbar“, „gh nicht angemeldet“); stderr/stdout nie in Antwort oder Log; HTTP-`500` ohne Stacktrace; Dienst liest keine `gh`-Konfigurations- oder Token-Dateien; Test mit gefälschtem stderr `ghp_…`.                                                       | #10, #16 |
| I-3 | **Lesen beliebiger Dateien** über den Server (siehe T-4, T-7).                                                             | hoch    | Siehe T-4, T-7. Zusätzlich: Transkripte (`~/.claude/projects/`) werden im Grundgerüst nicht gelesen.                                                                                                                                                                                                                                                     | #10, #16 |
| I-4 | Ungefilterte Weitergabe von GitHub-Feldern (zusätzliche JSON-Felder, z. B. `body`, Autor-E-Mails) in den Snapshot.         | mittel  | Parser bauen neue Objekte nur aus erlaubten Feldern; `gh` fragt nur die nötigen `--json`-Felder ab (ADR 0002 plus `isCrossRepository`, siehe S-4). Test: zusätzliche Felder in der Eingabe fehlen in der Ausgabe.                                                                                                                                        | #9, #16  |
| I-5 | Zwischenspeicher/Verlauf im Browser hält vertrauliche Titel (relevant bei privatem Repo).                                  | niedrig | `Cache-Control: no-store` für `/api/*`; Oberfläche speichert nichts in `localStorage`, `sessionStorage` oder Cookies; `Referrer-Policy: no-referrer`, damit Klicks auf GitHub-Links nichts über die lokale Adresse verraten.                                                                                                                             | #10, #11 |
| I-6 | Nachladen externer Ressourcen (CDN, Webfonts, Analyse) verrät Nutzung an Dritte und öffnet Skript-Einschleusung.           | mittel  | Alle Ressourcen im Build; CSP `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Kein Inline-`<script>`/`<style>` und keine externen URLs im gebauten `index.html` (statische Prüfung des Build-Outputs, kein Browser-Test). | #10, #11 |
| I-7 | Andere lokale Prozesse oder andere Windows-Benutzer (A4) lesen den Snapshot über `127.0.0.1`.                              | niedrig | Akzeptiert: Prozesse unter Marcs Konto können `gh` ohnehin selbst nutzen; der Snapshot enthält nur Titel/Status, keine Geheimnisse. Bei privatem Repo erneut bewerten (siehe unten).                                                                                                                                                                     | –        |
| I-8 | Vite-Entwicklungsserver ist im Heimnetz erreichbar oder liefert beliebige Dateien (bekannte Lückenklasse bei `server.fs`). | mittel  | `vite.config` setzt weder `server.host` noch `preview.host`; der Start nutzt nur den eigenen Sammeldienst mit dem fertigen Build, nie `vite dev`/`vite preview`.                                                                                                                                                                                         | #11, #12 |

### Denial of Service (Überlastung)

| ID  | Bedrohung                                                                                                       | Schwere | Gegenmaßnahme                                                                                                                                                                                                                          | Issue   |
| --- | --------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| D-1 | Viele Issues/PRs (A2 kann massenhaft Issues anlegen) oder riesige `gh`-Ausgabe blähen Speicher und Anzeige auf. | mittel  | `gh … --limit 200`; `maxBuffer` 5 MB; Parser begrenzen auf 200 Einträge und kürzen Texte. Überlauf führt zu `SourceError`, nicht zum Absturz.                                                                                          | #9, #16 |
| D-2 | Viele parallele Anfragen (A1/A4) lösen viele `gh`-Aufrufe aus (Rate-Limit von GitHub, CPU).                     | mittel  | Höchstens ein `gh`-Lauf gleichzeitig (gemeinsames Promise), Ergebnis 60 s zwischengespeichert; Anfragen lesen nur den Puffer. Test: 10 gleichzeitige Anfragen → genau ein Aufruf pro Befehl.                                           | #16     |
| D-3 | Hängender `gh`-Prozess (Netzwerk, Anmeldeabfrage).                                                              | mittel  | `timeout` 20 s mit Beenden des Prozesses; Umgebung `GH_PROMPT_DISABLED=1`, `GH_PAGER=` (leer), `NO_COLOR=1`; stdin geschlossen (`stdio: ['ignore', 'pipe', 'pipe']`).                                                                  | #16     |
| D-4 | Langsame oder riesige Anfragen (Slowloris, lange URLs).                                                         | niedrig | `server.headersTimeout`/`requestTimeout` z. B. 10 s; URL länger als 2048 Zeichen → `414`; Request-Body wird nie gelesen.                                                                                                               | #10     |
| D-5 | Rückwärtssuche in regulären Ausdrücken (ReDoS) bei bösartigen Titeln/Branchnamen/Frontmatter.                   | niedrig | Längen vor dem Matching begrenzen (Branch ≤ 255, Frontmatter ≤ 64 KB); nur einfache, verankerte Ausdrücke ohne verschachtelte Quantoren; deterministischer Test: Eingabe über dem Limit → `null`, ohne Regex-Lauf (keine Zeitmessung). | #9      |

### Elevation of Privilege (Rechteausweitung)

| ID  | Bedrohung                                                                                                                                  | Schwere | Gegenmaßnahme                                                                                                                                                                                                  | Issue    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| E-1 | **Missbrauch des `gh`-Logins** (Token kann schreiben): ein Fehler oder eine Manipulation lässt den Dienst schreibende Befehle ausführen.   | hoch    | Positivliste lesender Befehle im Aufrufer (siehe T-5); der Server hat keine Endpunkte außer `GET`; andere Methoden → `405`. Test: Aufrufer lehnt z. B. `['pr', 'merge', …]` ab.                                | #10, #16 |
| E-2 | **CSRF** (A1) gegen eine spätere schreibende Funktion.                                                                                     | niedrig | Heute keine schreibenden Endpunkte. Neue Methoden/Endpunkte mit Wirkung erfordern ein aktualisiertes Bedrohungsmodell (Token pro Sitzung, `Origin`-Prüfung).                                                   | #10      |
| E-3 | Start mit erhöhten Rechten (Admin unter Windows, `root`/`sudo` in WSL) oder Autostart vergrößert Schaden und Laufzeit.                     | mittel  | Dienst läuft als normaler Benutzer, ohne `sudo`; Startdatei braucht keine Admin-Rechte; kein Autostart (kein Run-Schlüssel, keine Aufgabenplanung, kein Autostart-Ordner).                                     | #12      |
| E-4 | Edge mit schwächenden Parametern gestartet (`--disable-web-security`, `--remote-debugging-port`) öffnet Marcs Browserprofil für Angreifer. | hoch    | Startdatei ruft Edge ausschließlich mit `--app=http://127.0.0.1:<port>/` auf (nie `localhost`), ohne weitere Sicherheits- oder Debug-Parameter.                                                                | #12      |
| E-5 | **Kompromittierte Abhängigkeit** (A5) in React/Vite-Kette.                                                                                 | mittel  | Nur die in ADR 0002 genannten Pakete, Versionen über Lockfile fixiert, `pnpm audit` ohne hohe/kritische Funde; Sammeldienst ohne Laufzeit-Abhängigkeiten; Build-Pakete laufen nur beim Bauen, nicht im Dienst. | #11      |

## Öffentlich vs. privat

| Aspekt                        | Repo öffentlich (heute)                   | Repo privat (später möglich)                                                                        |
| ----------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Herkunft der Titel            | Fremde → T-1, T-2, S-4, D-1 voll relevant | Nur Mitwirkende → Gegenmaßnahmen bleiben (Verteidigung in der Tiefe, Agenten können Fehler machen)  |
| Vertraulichkeit Snapshot      | Unkritisch, alles ohnehin öffentlich      | Vertraulich → S-1, S-2, I-5, I-7 werden wichtiger; Host-Prüfung und `no-store` sind bereits Pflicht |
| Was ist zu tun beim Umstellen | –                                         | Nichts am Code; I-7 neu bewerten, falls weitere Windows-Benutzer den PC nutzen                      |

Alle Gegenmaßnahmen gelten in beiden Fällen; keine wird vom Sichtbarkeitsstatus abhängig gemacht.

## Phase 2: Aktivitäts-Hook (zukünftig, nicht im Grundgerüst)

Nur Vorgaben für ein späteres, eigenes Issue mit eigenem Review; erfordert Änderungen an
geschützten Dateien (`.claude/settings.json`, `.claude/hooks/`) und damit Marcs Freigabe.

- **Erlaubte Felder je Zeile:** `ts` (ISO 8601, vom Hook selbst gesetzt), `event`
  (`SubagentStart` | `SubagentStop`), `agentType` (`^[a-z][a-z0-9-]{0,39}$`), `agentId`
  (`^[A-Za-z0-9_-]{1,64}$`), `branch` (Git-Branch des `cwd`, ≤ 255 Zeichen, nur
  `[A-Za-z0-9._/-]`). Alles andere wird verworfen, ungültige Felder führen zum Weglassen der Zeile.
- **Warum keine Inhalte:** Prompts, `last_assistant_message`, Befehle und Transkriptpfade
  können Geheimnisse, fremde Texte (Prompt-Injection) und private Daten enthalten. Für „wer
  arbeitet gerade“ reichen Start, Ende, Agent und Branch; jedes weitere Feld vergrößert nur das
  Risiko.
- **Datei:** `~/.local/state/cc-setup/agent-activity.jsonl`, Ordner `0700`, Datei `0600`,
  Öffnen ohne Symlink-Verfolgung (`O_NOFOLLOW`), nur anhängen.
- **Größenlimit:** höchstens 1 MB, dann Rotation auf genau eine Vorgängerdatei (`.1`); eine
  Zeile höchstens 1 KB.
- **Robustheit:** Hook läuft mit `"async": true`, endet immer mit Exit-Code 0 und blockiert nie
  einen Agenten; Fehler nur als kurze Meldung auf stderr.
- **Leser im Sammeldienst:** behandelt die Datei als nicht vertrauenswürdig (A4 kann sie
  schreiben): Größen- und Zeilenlimit, Validierung jeder Zeile mit denselben Regeln, ungültige
  Zeilen verwerfen.

## Restrisiken (akzeptiert)

- Lokale Prozesse unter Marcs Konto können den Snapshot lesen und den Port vorab belegen (S-3, I-7).
- Das Dashboard zeigt den Code der aktuell ausgecheckten Arbeitskopie; die Warnung bei
  Nicht-`main` mindert, verhindert aber nicht (T-6).
- Abhängigkeit von der Sicherheit von Edge, WSL-Localhost-Weiterleitung und `gh`.

## Prüfung im Review

Der Security-Agent prüft jeden PR zu #9–#12 und #16 gegen die Kennungen oben. Ein PR, der eine als
„hoch“ eingestufte Gegenmaßnahme seines Issues nicht umsetzt oder nicht testet, ist blockierend.
