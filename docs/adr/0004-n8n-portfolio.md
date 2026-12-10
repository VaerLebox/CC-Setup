# 0004 – n8n-Portfolio: Werkstatt, Schaufenster und Veröffentlichung

- Status: angenommen (2026-12-09), siehe „Entscheidungen von Marc (2026-12-09)“; Webseite,
  Diagramme, Pages und Artefakt-Prüfung (§1 Schaufenster-Aufbau, §7, §8, §9, §10 Schritt 5)
  ersetzt durch [ADR 0005](0005-n8n-portfolio-readme-showcase.md)
- Datum: 2026-12-09
- Issue: #24 (hängt von ADR 0003 / #23 ab)

## Kurzfassung (für Marc)

**Entscheidung (von Marc am 2026-12-09 angenommen):**

- **Werkstatt:** Die Agenten arbeiten in CC-Setup in einem neuen Paket `apps/n8n-portfolio`.
  Dort liegen nur **bereinigte** Workflows, Beschreibungen und ein kleines Werkzeug, das
  bereinigt, prüft und die Webseite erzeugt. Alle bestehenden Prüfungen gelten automatisch.
- **Schaufenster:** Das öffentliche Repo `n8n-automation-portfolio` in der Schaufenster-Org
  enthält nur das Ergebnis: Webseite, Workflows zum Herunterladen, Bilder. **Ein Commit pro
  Veröffentlichung**, keine Arbeitshistorie.
- **Veröffentlichen:** Du klickst im Schaufenster-Repo auf GitHub „Run workflow“ und gibst die
  Versionsnummer ein. Das Schaufenster holt sich den geprüften Stand selbst aus CC-Setup. Kein
  Agent kann allein etwas ins Schaufenster stellen.
- **n8n-Zugang für die Agenten:** der **offizielle MCP-Server von n8n** (in n8n eingebaut,
  Anmeldung per Browser), dazu ein **nur lesender** API-Schlüssel für den Export. Beides liegt nur
  auf deinem PC. Die Agenten bekommen in n8n ein **eigenes Benutzerkonto** und sehen deine
  Zugangsdaten und anderen Workflows nicht.
- **Bilder der Workflows:** Wir erzeugen selbst ein SVG-Bild aus dem Workflow (wie die
  n8n-Arbeitsfläche, nur schlichter). Keine fremden Dienste, die Besucher verfolgen könnten.
- **Webseite:** schlichtes, statisches HTML auf GitHub Pages, Englisch mit kurzer deutscher
  Zusammenfassung. Kein JavaScript, kein Framework.

**Was du tun musst:** Sicherung der zwei Prototypen, n8n aktualisieren, eine Einstellung für WSL
ändern, MCP und API-Schlüssel in n8n einschalten. Alles steht als deutsche Checkliste im Issue
„Marcs manuelle Schritte“.

## Kontext

- Ziel aus #24: öffentliches Portfolio fertiger n8n-Workflows für Bewerbungen als „AI Automation
  Specialist“. Start mit zwei Prototypen aus Marcs Bachelorarbeit, danach neue Workflows.
- n8n läuft auf Windows mit `n8n start` (lokal geprüft: **n8n 2.17.7**, Node.js 22.20.0).
  Aktuell auf npm: `latest` **2.50.8**, `stable` **2.49.9** (`npm view n8n dist-tags`,
  2026-12-09). Repo und Agenten laufen in WSL2 (Modus NAT, keine `.wslconfig`).
- Rohexporte dürfen in **kein** Repo. Docker kommt erst später.
- Identität und Organisationen: ADR 0003.

## Recherche (geprüft am 2026-12-09)

### Was ein n8n-Export enthält

- n8n-Doku: „Exported workflow JSON files include credential names and IDs. While IDs aren't
  sensitive, the names could be … HTTP Request nodes may contain authentication headers when
  imported from cURL. Remove or anonymize this information …“
  ([Export and import](https://docs.n8n.io/build/manage-workflows/export-and-import.md)).
- Felder laut n8n-Quellcode (`packages/workflow/src/interfaces.ts`, Branch `master`):
  - Workflow (`IWorkflowBase`): `id`, `name`, `description`, `active`, `isArchived`,
    `createdAt`, `updatedAt`, `nodes`, `connections`, `settings`, `staticData`, `pinData`,
    `versionId`, `activeVersionId`, `activeVersion`, `versionCounter`, `meta`, `nodeGroups`.
  - `meta` (`WorkflowFEMeta`): `instanceId`, `templateId`, `onboardingId`,
    `templateCredsSetupCompleted`.
  - Knoten (`INode`): `id`, `name`, `type`, `typeVersion`, `position`, `parameters`,
    `credentials` (je Typ `{ id, name }`), `webhookId`, `notes`, `disabled`, `retryOnFail`,
    `onError`, `extendsCredential`, `customTelemetryTags` u. a.
  - `settings` (`IWorkflowSettings`): u. a. `errorWorkflow` (ID), `callerIds`, `timezone`,
    `executionOrder`, `availableInMCP`, `credentialResolverId`, `customTelemetryTags`.
  - `pinData`: gespeicherte Testdaten je Knoten, also möglicherweise **echte Daten**.
- Geheimnisse können außerdem frei in `parameters` stehen: Header, URLs mit Tokens, E-Mail-
  Adressen, Tabellen-/Kanal-IDs, Code in Code-Knoten, Text in Notiz-Knoten.

### MCP-Server für Claude Code

| Option                                                        | Stand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Bewertung                                                                                                                                                                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Offizieller instanzweiter MCP-Server** (in n8n eingebaut)   | Einschalten unter _Instance settings → Instance-level MCP_; Anmeldung per OAuth (empfohlen) oder Token; Workflows einzeln freigeben (Standard: keiner). Werkzeuge u. a. `search_workflows`, `get_workflow_details` (Zugangsdaten entfernt), `validate_workflow`, `create_workflow_from_code`, `update_workflow`, `test_workflow`, `publish_workflow`. Bauen/Bearbeiten ab **2.12/2.13**, teilweise Updates ab **2.20**, `test_workflow` ab 2.15. Claude Code: `claude mcp add --transport http n8n <url>/mcp-server/http`. | Erste Wahl: keine zusätzliche Software, OAuth statt Klartext-Schlüssel, Freigabe pro Workflow, nutzt Benutzerrechte von n8n. Braucht ein Update von 2.17.7 auf eine aktuelle Version.                   |
| [czlonkowski/n8n-mcp](https://github.com/czlonkowski/n8n-mcp) | npm `n8n-mcp` **2.106.0** (2026-12-03), MIT, ca. 23.400 Sterne, aktiv. Doku-/Validierungswerkzeuge ohne n8n-Verbindung; 22 Verwaltungswerkzeuge mit `N8N_API_URL`/`N8N_API_KEY` (voller API-Schlüssel). **Telemetrie standardmäßig an**, sammelt bereinigte Workflows für Datensätze und ML-Modelle mit unbefristeter Lizenz ([PRIVACY.md](https://github.com/czlonkowski/n8n-mcp/blob/main/PRIVACY.md)).                                                                                                                  | Verworfen: Drittsoftware per `npx` (in `.claude/settings.json` gesperrt), API-Schlüssel mit Schreibrecht im Klartext, Telemetrie mit Workflow-Inhalten. Die offizielle Lösung kann inzwischen dasselbe. |

Quellen: [Use n8n MCP server](https://docs.n8n.io/connect/connect-to-n8n-mcp-server.md),
[MCP server tools reference](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference.md),
[MCP client examples](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-client-examples.md).

### API-Schlüssel

- Erzeugen unter _Instance settings → n8n API_, mit Ablaufdatum. Ab n8n **2.14.0** gibt es
  **Scopes** in allen Editionen, z. B. `workflow:read`, `workflow:list`
  ([Authentication](https://docs.n8n.io/connect/n8n-api/authentication.md)).
- Community Edition: Workflows und Zugangsdaten sieht nur der Besitzer der Instanz und der
  Nutzer, der sie angelegt hat
  ([Compare editions](https://docs.n8n.io/deploy/host-n8n/community-edition-features.md)).
  Ein eigener n8n-Nutzer für die Agenten trennt also deren Arbeit von Marcs Daten.
- `create_workflow_from_code` weist vorhandene Zugangsdaten **automatisch** zu (Tool-Referenz).
  Auch deshalb ein eigener Nutzer: Dort gibt es nur Test-Zugangsdaten.

### WSL erreicht n8n auf Windows

- NAT-Modus (Marcs heutige Einstellung): Linux erreicht Windows nur über die Host-IP
  (`ip route show | grep -i default`, bei Marc `172.30.48.1`), und der Windows-Dienst muss dafür
  auf mehr als `127.0.0.1` lauschen, also im LAN-Sinne erreichbar sein.
- Mirrored-Modus (`networkingMode=mirrored` unter `[wsl2]` in `.wslconfig`, ab Windows 11 22H2;
  Marcs Build 26300 erfüllt das): Linux erreicht Windows-Dienste über **`127.0.0.1`** (`::1` wird
  nicht unterstützt) ([Microsoft: WSL networking](https://learn.microsoft.com/en-us/windows/wsl/networking)).
  Der Zugriff von Windows auf WSL-Dienste über `127.0.0.1` bleibt erhalten (ADR 0002).
- **Nebenwirkung des Mirrored-Modus:** Microsoft nennt als Eigenschaft ausdrücklich „Connect to
  WSL directly from your LAN“. Ein Dienst in WSL, der auf `0.0.0.0` bzw. `::` lauscht, kann dann
  im Heimnetz sichtbar werden (geregelt durch die Hyper-V-Firewall von Windows). Im NAT-Modus
  war das ohne Portweiterleitung nicht der Fall.
- n8n lauscht standardmäßig auf **allen** Schnittstellen (`N8N_LISTEN_ADDRESS`, Standard `::`,
  [Deployment-Variablen](https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/deployment.md)).
  Hat Marc beim ersten Start die Windows-Firewall-Frage bestätigt, ist sein n8n heute im Heimnetz
  erreichbar. **Sicherheitshinweis**, wird mit `N8N_LISTEN_ADDRESS=127.0.0.1` behoben.

### Darstellung der Workflows

| Option                                                                                                                                                      | Befund                                                                                                                                                                                                                                           | Bewertung                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `<n8n-demo>` Web Component (npm `@n8n_io/n8n-demo-component` **1.0.20**, ISC)                                                                               | Interaktive Vorschau wie auf n8n.io. Lädt die Darstellung als iframe von `https://n8n-preview-service.internal.n8n.cloud/workflows/demo` (im Paket geprüft). Das verlinkte Quell-Repo `n8n-io/n8n-demo-webcomponent` ist nicht erreichbar (404). | Schön, aber jeder Besucher lädt von n8n-Servern (IP-Adresse geht an n8n), kein offizieller Support. Siehe E3. |
| [n8n-snap](https://pypi.org/project/n8n-snap) (Python, Playwright)                                                                                          | Erzeugt PNG-Bilder, nutzt intern dieselbe Web Component und braucht Internet.                                                                                                                                                                    | Verworfen: Python, Browser-Automatisierung, externer Dienst.                                                  |
| Mermaid ([GitHub rendert Mermaid in Markdown](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams)) | Aus den Verbindungen lässt sich ein Flussdiagramm erzeugen. Auf GitHub Pages bräuchte es die Mermaid-Bibliothek (JavaScript). Das Layout weicht von der n8n-Arbeitsfläche ab.                                                                    | Verworfen als Hauptweg (zweite Darstellung, JS auf der Seite).                                                |
| **Eigenes SVG aus `position` und `connections`**                                                                                                            | Die Knoten haben feste Koordinaten aus der Arbeitsfläche. Ein kleines, getestetes TypeScript-Modul zeichnet Kästen, Namen, Typ-Kürzel und Verbindungslinien.                                                                                     | **Gewählt:** keine Abhängigkeit, keine externen Anfragen, überall anzeigbar (README und Seite).               |

## Entscheidung

### 1. Werkstatt und Schaufenster

- **Werkstatt = Paket `apps/n8n-portfolio` in CC-Setup** (Werkstatt-Org, ADR 0003). Gründe:
  TypeScript-Werkzeuge, CI, Rulesets, Agenten und Bot-Token sind schon da; ein eigenes Repo
  müsste all das doppelt pflegen.
- **Schaufenster = `<schaufenster-org>/n8n-automation-portfolio`** (öffentlich). Enthält nur
  den Build, Historie: ein Commit pro Release.
- Verworfen: eigenes Werkstatt-Repo aus einer Vorlage (doppelte Pflege); direkt im Schaufenster
  arbeiten (Arbeitshistorie öffentlich, Agenten bräuchten Zugang zur Schaufenster-Org).

Aufbau der Werkstatt:

```
apps/n8n-portfolio/
  package.json            # Skripte: pull, check, build (+ lint, typecheck, test)
  portfolio.json          # Version, Titel, Einleitung (en), Zusammenfassung (de), Reihenfolge
  CHANGELOG.md            # ein Abschnitt pro Release
  workflows/<slug>/
    workflow.json         # NUR bereinigt
    meta.json             # Beschreibung, Einrichtung, Zugangsdaten-Typen, erlaubte Werte
  src/                    # sanitize, check, render-svg, render-site, n8n-api, cli
  dist/showcase/          # Build-Ausgabe (gitignored) = exakter Inhalt des Schaufensters
```

Aufbau des Schaufensters (Build-Ausgabe):

```
README.md                 # Englisch, kurze deutsche Zusammenfassung, Link zur Seite
LICENSE                   # MIT für die Workflow-Dateien
CHANGELOG.md
.nojekyll
index.html  style.css     # Startseite
workflows/<slug>/index.html  workflow.json  diagram.svg  README.md
```

### 2. n8n-Zugang der Agenten

- **Offizieller MCP-Server** von n8n, Anmeldung per **OAuth** als eigener n8n-Nutzer
  `claude-agents` (Rolle Member). In Claude Code auf **Benutzerebene** eingetragen
  (`claude mcp add --scope user --transport http n8n http://127.0.0.1:5678/mcp-server/http`),
  damit es in allen Worktrees gilt und nichts davon im Repo liegt.
- Voraussetzung: n8n auf aktuelle `stable`-Version aktualisieren (mindestens 2.20 für
  teilweise Updates; heute 2.49.9), vorher vollständige Sicherung.
- Nachtrag: Der MCP-Server ist als `http://localhost:5678/mcp-server/http` eingetragen, weil
  die OAuth-Metadaten von n8n `localhost` nennen (siehe #27 Teil B, Schritt 9). Sicherheitstechnisch
  gleichwertig, da n8n nur auf `127.0.0.1` lauscht. Das Export-Werkzeug (§3) akzeptiert weiterhin
  nur `127.0.0.1`.
- Workflows werden **einzeln** für MCP freigegeben; „Auto-expose“ bleibt aus.
- Im Agenten-Nutzer nur **Test-Zugangsdaten** (keine echten Konten, keine Kosten-Schlüssel
  ohne Limit).
- In n8n: _Instance-level MCP → Allowed callback URLs_ auf **Only trusted URLs** stellen
  (Standard ist „jede URL“). Eingetragen wird nur die Rückruf-Adresse von Claude Code mit fest
  eingestelltem Port (`claude mcp add … --callback-port <port>` →
  `http://localhost:<port>/callback`).
- Erlaubte MCP-Werkzeuge: **einzeln mit vollem Namen** in `.claude/settings.json` (geschützt),
  keine Muster wie `get_*` oder `list_*`. Namen laut
  [Tool-Referenz](https://docs.n8n.io/connect/connect-to-n8n-mcp-server/mcp-server-tools-reference.md),
  in Claude Code jeweils als `mcp__n8n__<name>`:

  | Zweck           | Erlaubt                                                                                                                                                                                      |
  | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Workflows lesen | `search_workflows`, `get_workflow_details`, `get_workflow_history`, `get_workflow_version`, `get_workflow_versions_diff`, `search_projects`, `search_folders`, `list_workflow_tags`          |
  | Bauen (Hilfe)   | `get_workflow_sdk_reference`, `get_workflow_best_practices`, `search_nodes`, `get_node_types`, `explore_node_resources` (löst Listen wie Tabellen/Kanäle über die **Test**-Zugangsdaten auf) |
  | Bauen (Ändern)  | `validate_workflow`, `validate_node_config`, `create_workflow_from_code`, `update_workflow`                                                                                                  |
  | Testen          | `prepare_workflow_pin_data`, `test_workflow` (mit Testdaten statt echter Dienste)                                                                                                            |

  **Ausdrücklich gesperrt** (Deny-Regeln, damit sie auch nicht nachgefragt werden):
  Zugangsdaten (`list_credentials`, `update_credential_description`), Ausführungen
  (`execute_workflow`, `get_workflow_execution`, `search_workflow_executions`; können echte
  Daten enthalten), Instanz-Aktivität (`get_instance_context`, `get_instance_activity`,
  `expand_instance_activity`, `get_node_usage`), Veröffentlichen und Verwerfen
  (`publish_workflow`, `unpublish_workflow`, `archive_workflow`, `restore_workflow_version`),
  sowie alle Agenten-, Skill-, Nutzereinstellungs- und Datentabellen-Werkzeuge. Neue Werkzeuge
  künftiger n8n-Versionen sind damit nicht freigegeben; sie kommen nur per PR (Marcs Freigabe)
  dazu. Vor der Umsetzung gleicht #28 die Liste mit der dann installierten n8n-Version ab.

### 3. API-Schlüssel für den Export

- Erzeugt **als `claude-agents`**, Scopes nur `workflow:read` und `workflow:list`, Ablauf
  90 Tage.
- Liegt in `~/.config/cc-setup/n8n.env` (WSL, Rechte `0600`), **außerhalb** jedes Repos.
  Inhalt: `N8N_URL=http://127.0.0.1:5678`, `N8N_API_KEY=…`. Eine `.env.example` im Paket zeigt
  das Format ohne Werte. Lesesperre für die Datei in `.claude/settings.json` (geschützt).
- Das Export-Werkzeug akzeptiert nur Loopback-Adressen (`127.0.0.1`), sonst Abbruch, damit der
  Schlüssel nie an einen anderen Rechner geht. Fehlermeldungen enthalten nie den Schlüssel.

### 4. Netzwerk

- WSL auf **Mirrored-Modus** umstellen (siehe E2); n8n auf Windows mit
  `N8N_LISTEN_ADDRESS=127.0.0.1` starten. Einheitliche Adresse: `http://127.0.0.1:5678`.
- Weil der Mirrored-Modus WSL aus dem Heimnetz erreichbar machen kann: **Alle Dienste in WSL
  binden an `127.0.0.1`** (z. B. das Dashboard aus ADR 0002, Dev-Server). Das Bedrohungsmodell
  (#25) prüft die Hyper-V-Firewall-Einstellung und ob eingehende Verbindungen nach WSL
  ausdrücklich gesperrt werden sollen.
- Verworfen: NAT + n8n auf allen Schnittstellen (im Heimnetz sichtbar); NAT + Bindung an die
  WSL-Adapter-IP (ändert sich bei Neustarts, Firewall-Regel nötig).

### 5. Bereinigung (Sanitizer) – Allowlist und „im Zweifel Abbruch“

Ablauf `pull <workflowId> <slug>`:

1. Workflow über `GET /api/v1/workflows/{id}` holen.
2. Rohdatei nach `~/.local/share/cc-setup/n8n-raw/<slug>-<zeit>.json` (Ordner `0700`, Datei
   `0600`), **nie** in einen Repo-Ordner. Ältere Rohdateien als 30 Tage werden gelöscht.
3. Bereinigen (Regeln unten), Ergebnis nach `workflows/<slug>/workflow.json`.
4. Prüfen (`check`); bei Befunden Exit-Code 1 und Liste mit JSON-Pfad.

Transformationen:

| Bereich         | Regel                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow-Felder | Nur behalten: `name`, `nodes`, `connections`, `settings.executionOrder`. Entfernt: `id`, `active`, `isArchived`, Zeitstempel, `staticData`, **`pinData`**, `versionId`, `activeVersionId`, `activeVersion`, `versionCounter`, **`meta`** (u. a. `instanceId`), `tags`, `shared`, `nodeGroups`, übrige `settings` (u. a. `errorWorkflow`, `callerIds`).                                      |
| Knoten-Felder   | Nur behalten: `id`, `name`, `type`, `typeVersion`, `position`, `parameters`, `disabled`, `notes`, `notesInFlow`, `retryOnFail`, `maxTries`, `waitBetweenTries`, `alwaysOutputData`, `executeOnce`, `onError`, `continueOnFail`. Entfernt: **`credentials`** (Typen werden als „benötigte Zugangsdaten“ gemeldet), **`webhookId`**, `extendsCredential`, `customTelemetryTags`, Unbekanntes. |
| Parameter       | E-Mail-Adressen → `user@example.com`. Werte von Headern/Query-Parametern mit Namen wie `authorization`, `cookie`, `x-api-key`, `api_key`, `token`, `secret`, `password` → `YOUR_<NAME>`. Alles andere bleibt und wird geprüft.                                                                                                                                                              |

Prüfung `check` (läuft beim `pull`, in `pnpm verify`/CI für alle Dateien in `workflows/` und
noch einmal auf der Build-Ausgabe vor dem Veröffentlichen). Jeder String wird untersucht
(inkl. Code-Knoten und Notiz-Knoten). Befund → Abbruch:

- Unbekannte Felder (Struktur nicht auf der Allowlist), Datei > 1 MB, ungültiges JSON.
- Geheimnis-Muster: u. a. `sk-`, `sk-ant-`, `ghp_`, `github_pat_`, `xox[abprs]-`, `AKIA`,
  `AIza`, JWT (`eyJ….eyJ…`), `Bearer <Token>`, PEM-Blöcke, lange zufällig wirkende Zeichenketten
  (Entropie-Schwelle, Länge ≥ 32).
- E-Mail-Adressen außer `@example.com`/`@example.org`/`@example.net`.
- URLs mit `localhost`, `127.*`, privaten IP-Bereichen, `*.local`, `*.internal`, Tunnel-
  Diensten (`ngrok`, `trycloudflare`), `*.app.n8n.cloud`, Webhook-Pfaden mit UUID; außerdem
  URLs, deren Host nicht auf der globalen Allowlist bekannter öffentlicher APIs steht.
- Lokale Pfade (`C:\Users\`, `/home/`, `/mnt/c/`), IP-Adressen.
- Ausnahmen nur über `meta.json` → `allowedValues` mit JSON-Pfad, Wert und Begründung (im PR
  sichtbar und vom Review geprüft).
- **Befunde werden maskiert ausgegeben** (erste 4 Zeichen + Länge), weil CI-Logs öffentlich sind.

Abnahme: Eine bereinigte Datei lässt sich in n8n über „Import from File“ wieder importieren
(manueller Test durch einen Agenten mit dem Agenten-Nutzer).

### 6. Secret Scanning

- Eigene Prüfung (Punkt 5) in `pnpm verify` und CI.
- GitHub Secret Scanning mit Push-Schutz ist auf CC-Setup an und wird im Schaufenster ebenso
  eingeschaltet.
- Kein zusätzliches Werkzeug (z. B. gitleaks) jetzt; das Bedrohungsmodell kann es empfehlen
  (dann eigenes Issue, neue Abhängigkeit begründen).

### 7. Darstellung

- Eigenes SVG je Workflow (`diagram.svg`): Knoten an ihrer Position aus n8n, Name (gekürzt),
  Typ-Kürzel, Kategorie-Farbe, Verbindungen als Kurven; Notiz-Knoten als helle Flächen.
  Alle Texte XML-escaped, keine Skripte, keine externen Verweise im SVG.
- Keine n8n-Icons (Lizenzfrage), keine externe Vorschau (siehe E3).

### 8. Landing Page

- Statisches HTML, erzeugt von `build` mit Template-Strings und einer zentralen, getesteten
  Escape-Funktion. Kein Framework, kein JavaScript, eine CSS-Datei.
- `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self'; style-src 'self'">`.
- Startseite: kurze Vorstellung (Englisch), Abschnitt „Kurz auf Deutsch“, Karten pro Workflow
  (Bild, Titel, Nutzen, benötigte Dienste). Detailseite: Problem, Lösung, Ablauf, Einrichtung,
  benötigte Zugangsdaten, Download.
- GitHub Pages aus Branch `main`, Ordner `/` (Einstellung in der Schaufenster-Org durch Marc).
  Adresse: `https://<schaufenster-org>.github.io/n8n-automation-portfolio/`.

### 9. Download-Format

- Je Workflow die bereinigte `workflow.json` (Import in n8n über „Import from File“ oder
  Einfügen auf der Arbeitsfläche). „Import from URL“ entfällt laut n8n-Doku ab n8n 3.0, deshalb
  Download-Link mit `download`-Attribut plus kurze Anleitung.
- Kein ZIP, kein `.n8np` (n8n-Pakete sind laut Doku noch „Preview“).

### 10. Veröffentlichen

1. Agenten bauen/ändern Workflows in n8n (MCP), exportieren mit `pull`, beschreiben sie in
   `meta.json`, PR in CC-Setup (normale Prüfungen, Auto-Merge).
2. Release-PR: Version in `portfolio.json` erhöhen, Abschnitt in `CHANGELOG.md`.
3. Nach dem Merge setzt ein Agent den Tag `portfolio-vX.Y.Z` auf den Merge-Commit in `main`.
   Ein Tag-Ruleset in CC-Setup (`refs/tags/portfolio-v*`: Löschen, Verschieben und
   Force-Push gesperrt, kein Bypass für den Bot) verhindert, dass ein Tag später auf anderen
   Code zeigt.
4. **Pull statt Push:** **Marc** startet im **Schaufenster-Repo** _Actions → „Publish
   portfolio“ → Run workflow_ und gibt die Version `X.Y.Z` ein. Nur wer Schreibrecht im
   Schaufenster hat (nur Marc; der Bot ist kein Mitglied), kann den Workflow starten.
5. Der Workflow `.github/workflows/publish-portfolio.yml` **im Schaufenster-Repo**
   (`on: workflow_dispatch`, Actions per SHA fixiert, keine Geheimnisse):
   - Eingabe als SemVer prüfen (über `env:`, nie direkt in `run:` eingesetzt).
   - Job `build` (`permissions: contents: read`): öffentliches CC-Setup am Tag
     `portfolio-vX.Y.Z` auschecken (`persist-credentials: false`); prüfen, dass der Tag-Commit
     in `main` enthalten ist und `portfolio.json` dieselbe Version hat; `pnpm install
--frozen-lockfile`, `check`, `build`; `build` prüft seine Ausgabe selbst (`verifyOutput`:
     verbotene Konstrukte, Adress-Allowlist, Textprüfungen); `dist/showcase/` als Artefakt
     hochladen.
   - Job `publish` (`needs: build`, `permissions: contents: write`, **kein** `pnpm install`):
     Artefakt laden, mit der eigenen Publish-Sperre prüfen (Dateityp-Liste, Größe, dieselbe
     Sperrliste verbotener Konstrukte wie `verifyOutput`, Content-Security-Policy-Zeile in jeder
     HTML-Seite), eigenes Repo auschecken, Abbruch wenn Tag `vX.Y.Z` schon existiert, alles
     außer `.git/` und `.github/` durch das Artefakt ersetzen, **ein Commit** `release: vX.Y.Z`
     (Quell-Commit von CC-Setup in der Nachricht) als `github-actions[bot]`, Tag `vX.Y.Z`,
     normaler Push mit dem eigenen `GITHUB_TOKEN` (kein Force). Die Commit-Logik ist ein
     getestetes Node-Skript ohne Abhängigkeiten aus CC-Setup (gleicher geprüfter Commit).
6. Die Workflow-Datei hat ihre Vorlage in CC-Setup unter `.github/showcase/publish-portfolio.yml`
   (geschützt durch CODEOWNERS, läuft dort nicht). Marc legt sie einmalig im Schaufenster an und
   aktualisiert sie nur selbst; der `GITHUB_TOKEN` darf Workflow-Dateien ohnehin nicht ändern.
7. Schaufenster-Ruleset: `main` und Tags `v*` – Löschen, Force-Push und Änderungen nur für
   GitHub Actions (`actor_type: Integration`, `actor_id: 15368`) und Marc (`User`).
8. Historie im Schaufenster: ein Einrichtungs-Commit (Workflow-Datei) und danach **ein Commit pro
   Release**.

Abwägung: Gegenüber dem früheren Entwurf (Workflow in CC-Setup, Deploy-Key im Environment
`showcase-release`) entfallen Deploy-Key, Environment und Geheimnis in CC-Setup sowie der
fehleranfälligste Handgriff für Marc (SSH-Schlüssel erzeugen und kopieren). In CC-Setup liegt
damit kein Schlüssel, den ein Bot-Branch mit geändertem Workflow abgreifen könnte. Preis: Das
Schaufenster enthält eine Workflow-Datei. Siehe Entscheidung E4.

## Schnittstellen (Vorschlag, im Paket `apps/n8n-portfolio`)

Nur dieses Paket nutzt die Typen, daher kein Umzug nach `packages/shared` (keine Abstraktion
auf Vorrat). Für Slugs/Dateinamen wird `sanitizeFileName` aus `@cc-setup/shared` genutzt.

```ts
/** portfolio.json */
export interface PortfolioManifest {
  /** SemVer, z. B. "1.0.0" */
  version: string;
  title: string;
  /** Einleitung, Englisch, ≤ 1000 Zeichen */
  introEn: string;
  /** Kurze deutsche Zusammenfassung, ≤ 600 Zeichen */
  summaryDe: string;
  /** Slugs in Anzeigereihenfolge; jeder muss als Ordner existieren */
  workflows: string[];
}

/** workflows/<slug>/meta.json – alle Texte Englisch, reiner Text (kein HTML, kein Markdown) */
export interface WorkflowMeta {
  /** /^[a-z0-9]+(-[a-z0-9]+)*$/, ≤ 60 Zeichen, gleich dem Ordnernamen */
  slug: string;
  title: string;
  /** Ein Satz für die Karte, ≤ 200 Zeichen */
  summary: string;
  problem: string;
  solution: string;
  steps: string[];
  setup: string[];
  /** Vom Sanitizer gemeldete Zugangsdaten-Typen, z. B. "openAiApi" */
  requiredCredentials: string[];
  origin: 'thesis' | 'new';
  allowedValues: AllowedValue[];
}

export interface AllowedValue {
  /** JSON-Pfad, z. B. "nodes[3].parameters.url" */
  path: string;
  value: string;
  reason: string;
}

export interface SanitizedNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  disabled?: boolean;
  notes?: string;
  notesInFlow?: boolean;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  alwaysOutputData?: boolean;
  executeOnce?: boolean;
  onError?: 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';
  continueOnFail?: boolean;
}

export interface SanitizedWorkflow {
  name: string;
  nodes: SanitizedNode[];
  connections: Record<string, unknown>;
  settings: { executionOrder?: 'v0' | 'v1' };
}

export type FindingKind =
  | 'unknown-field'
  | 'too-large'
  | 'secret-pattern'
  | 'high-entropy'
  | 'email'
  | 'private-url'
  | 'unknown-host'
  | 'local-path'
  | 'ip-address';

export interface Finding {
  kind: FindingKind;
  path: string;
  /** Maskiert: erste 4 Zeichen + "…(<Länge>)" */
  excerpt: string;
}

export interface SanitizeResult {
  workflow: SanitizedWorkflow;
  requiredCredentials: string[];
  /** Was ersetzt wurde (Pfad + Art), ohne Originalwerte */
  replacements: { path: string; kind: 'email' | 'secret-header' }[];
  findings: Finding[];
}

// Reine Funktionen (ohne Ein-/Ausgabe, vollständig getestet):
// sanitizeWorkflow(raw: unknown): SanitizeResult
// checkWorkflow(workflow: unknown, meta: WorkflowMeta): Finding[]
// parsePortfolioManifest(json: unknown): PortfolioManifest   (wirft bei ungültiger Eingabe)
// parseWorkflowMeta(json: unknown): WorkflowMeta
// renderWorkflowSvg(workflow: SanitizedWorkflow): string
// renderSite(manifest: PortfolioManifest, entries: { meta: WorkflowMeta; workflow: SanitizedWorkflow }[]): Map<string, string>
```

Validierung mit handgeschriebenen Typwächtern wie in ADR 0002, kein neues Paket. Der
HTTP-Aufruf an n8n nutzt `fetch` aus Node.js 22, keine Abhängigkeit.

## Alternativen (Zusammenfassung)

- Werkstatt als eigenes Repo: doppelte Pflege von CI, Rulesets, Agenten. Verworfen.
- `n8n-mcp` statt offiziellem MCP: Telemetrie mit Workflow-Inhalten, Drittsoftware, voller
  API-Schlüssel. Verworfen.
- Agent exportiert über MCP (`get_workflow_details`) und schreibt selbst Dateien: Rohdaten
  liefen durch das Modell und könnten im Repo landen. Verworfen zugunsten des deterministischen
  `pull`.
- Denylist statt Allowlist beim Bereinigen: übersieht neue Felder künftiger n8n-Versionen.
  Verworfen.
- Static-Site-Generator (Astro, Eleventy, Jekyll): neue Abhängigkeit für wenige Seiten.
  Verworfen.
- Bot-Token für das Schaufenster: siehe ADR 0003, Punkt 8. Verworfen.
- Veröffentlichen per Push aus CC-Setup (Workflow in CC-Setup, Deploy-Key mit Schreibrecht im
  Environment `showcase-release` mit Marcs Pflicht-Freigabe): hält das Schaufenster frei von
  Workflow-Dateien, legt aber einen Schreibschlüssel in CC-Setup ab und braucht mehr Handgriffe.
  Zurückgestellt zugunsten „Pull statt Push“ (E4, umkehrbar).

## Folgen

- Neues Paket `apps/n8n-portfolio` ohne Laufzeit-Abhängigkeiten.
- Geschützte Dateien betroffen: `.github/showcase/publish-portfolio.yml` (Vorlage),
  `.github/rulesets/` (Tag-Ruleset `portfolio-v*`), `.claude/settings.json` (MCP-Allowlist,
  Lesesperre `~/.config/cc-setup/n8n.env`) → Marcs Freigabe.
- Das Schaufenster enthält eine Workflow-Datei (E4).
- Mirrored-Modus: WSL kann aus dem Heimnetz erreichbar werden. Alle WSL-Dienste binden deshalb
  an `127.0.0.1`; #25 bewertet die Hyper-V-Firewall.
- Sicherheitsrelevant (Bedrohungsmodell vor Umsetzung): Sanitizer und Prüfung, API-Schlüssel,
  MCP-Rechte, Netzwerk (n8n-Bindung, Mirrored-Modus), Veröffentlichungs-Workflow im
  Schaufenster, HTML/SVG-Ausgabe (Escaping).
- n8n muss aktualisiert werden; Marc sichert vorher.
- Der Inhalt in CC-Setup ist öffentlich (bereinigt). Die Werkstatt verlinkt nicht vom
  Schaufenster aus, ist aber auffindbar. Rohdaten liegen nie im Repo.
- Docker-Compose zum Ausprobieren ist ein späteres Issue (Nicht-Ziel in #24).

## Umsetzung

Reihenfolge (gemeinsam mit ADR 0003; sicherheitsrelevant = Label `security`):

1. #25 – Bedrohungsmodelle (security) · sicherheitsrelevant
2. #26 – `ai-review` und Ruleset (devops, geschützt) · sicherheitsrelevant · parallel zu #25
3. #27 – Marcs manuelle Schritte (Teil A nach #26, Teil B sofort, Teil C nach #32) ·
   sicherheitsrelevant
4. #28 – Umzug auf die Bot-Identität, Guard, Rechte (devops, geschützt) · sicherheitsrelevant ·
   nach #25, #26, #27 Teil A
5. #29 – Paket, Parser, Sanitizer (backend) · sicherheitsrelevant · nach #25
6. #36 – Prüfung (`check`) und CLI (backend) · sicherheitsrelevant · nach #29
7. #30 – `pull` aus der lokalen n8n-API (backend) · sicherheitsrelevant · nach #29, #36, #28,
   #27 Teil B
8. #31 – SVG und Landing Page (frontend) · sicherheitsrelevant (Escaping) · nach #29, #36,
   parallel zu #30
9. #32 – Veröffentlichungs-Workflow im Schaufenster (devops, geschützt) · sicherheitsrelevant ·
   nach #31, #28
10. #33 – Erstes Release v1.0.0 mit den zwei Prototypen (backend) · sicherheitsrelevant · nach
    #30, #31, #32, #27 Teil B und C

## Entscheidungen von Marc (2026-12-09)

Quelle: #24.

**E2 – Mirrored-Modus:** ja (MCP muss funktionieren). Damit erreichen die Agenten n8n unter
`127.0.0.1`, und n8n muss nicht im Heimnetz sichtbar sein. Verworfene Alternative: NAT behalten
und n8n an die wechselnde WSL-Adapter-Adresse binden (fehleranfällig).

**E3 – Interaktive Vorschau:** nein; statische Bilder (erzeugtes SVG oder Screenshots, je
nachdem, was einfacher ist) reichen. Die eingebettete Vorschau hätte bei jedem Besucher Inhalte
von n8n-Servern geladen und an einer nicht offiziell gepflegten Komponente gehangen. Kann später
nachgerüstet werden.

**E4 – Veröffentlichung:** Variante A, „Pull statt Push“. Das Schaufenster holt sich jedes
Release selbst aus CC-Setup; dafür liegt dort eine Workflow-Datei. Vorteil: kein Schlüssel in
CC-Setup, weniger Handgriffe für Marc. Umkehrbar: Alternative ist der Push aus CC-Setup mit
Deploy-Key (siehe „Alternativen“).

(E1 steht in ADR 0003: Option a, zwei Organisationen.)
