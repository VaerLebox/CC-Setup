# 0002 – Agenten-Dashboard: lokale Web-App mit Sammeldienst in WSL

- Status: angenommen (2026-12-07), siehe „Entscheidungen von Marc“
- Datum: 2026-12-07
- Issue: #4

## Kurzfassung (für Marc)

**Empfehlung:** Wir bauen ein kleines, eigenes Dashboard, das wie eine App in einem eigenen
Fenster auf Windows erscheint, technisch aber eine Webseite ist. Ein winziges Programm in WSL
(dort, wo Repo, Agenten und dein GitHub-Login schon liegen) sammelt alle 60 Sekunden die Daten
und stellt sie nur auf deinem eigenen PC bereit (Adresse `127.0.0.1`, von außen nicht
erreichbar). Windows öffnet die Seite per Doppelklick auf eine Verknüpfung in einem
App-Fenster von Edge.

**Warum so?**

- **Kein neues Login, kein Token:** Der Sammeldienst nutzt den `gh`-Login, den es in WSL schon
  gibt. Es wird kein Schlüssel gespeichert oder ins Repo geschrieben.
- **Klein und einfach:** Keine neue Programmiersprache (Tauri bräuchte Rust), kein 100-MB-Paket
  (Electron), kein Installer. Wir bleiben bei TypeScript und React wie in ADR 0001.
- **Nur lesen:** Das Dashboard zeigt an, es startet, stoppt oder ändert nichts.
- **Fertige Werkzeuge passen nicht:** Es gibt einige Open-Source-Dashboards für Claude Code,
  aber keines zeigt GitHub-Issues und PRs pro Agent, und alle speichern komplette Gesprächs-
  und Befehlsinhalte. Das ist mehr Risiko als Nutzen.

**Was du zuerst siehst (Grundgerüst):** alle Agenten mit ihrer Rolle, je Agent die offenen
Issues und PRs mit Ampel für die Prüfungen, automatische Aktualisierung. „Welcher Agent arbeitet
gerade jetzt?“ kommt in Phase 2, weil dafür eine geschützte Regeldatei geändert werden muss.

## Kontext

- Agenten sind in `.claude/agents/*.md` definiert (Moderator + 8 Spezialisten), mit YAML-
  Frontmatter (`name`, `description`, `model`, `color`, …).
- Arbeitsstand liegt auf GitHub (Issues mit Label `agent:<name>`, PRs, Check-Runs) und lokal in
  WSL (Claude-Code-Sitzungen, Subagenten, Worktrees unter `.claude/worktrees/`).
- Repo, Node.js und `gh` laufen in WSL2 (Ubuntu). Das Dashboard soll auf Windows laufen.
- Das Repo ist **öffentlich**: Issue- und PR-Titel können von Fremden stammen und sind als
  nicht vertrauenswürdige Eingabe zu behandeln.
- Das Repo bleibt vorerst öffentlich (siehe „Folgen“).
- Rahmen aus #4: nur lokal, keine Cloud, lokale Server nur auf `127.0.0.1`, kein Token im Repo
  oder im Klartext, nur lesend, neue Frameworks brauchen Marcs OK.

## Recherche

### Vorhandene Werkzeuge

| Projekt                                                                                                                     | Stand (geprüft 2026-12-07)             | Was es kann                                                                        | Passt es?                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [simple10/agents-observe](https://github.com/simple10/agents-observe)                                                       | MIT, ~740 Sterne, letzter Push 2026-09 | Claude-Code-Plugin, Hooks → API-Server mit SQLite → React-Dashboard, Subagent-Baum | Nein: braucht Docker, speichert volle Hook-Inhalte (Befehle, Dateiinhalte), kein GitHub-Bezug, keine Auth    |
| [hoangsonww/Claude-Code-Agent-Monitor](https://github.com/hoangsonww/Claude-Code-Agent-Monitor)                             | MIT, ~1.200 Sterne, aktiv              | Express + SQLite + WebSockets + React, Electron-Desktop-App, bindet an `127.0.0.1` | Nein: sehr großer Umfang (Server, MCP, VS-Code-Extension, Plugins), speichert Transkripte, kein GitHub-Bezug |
| [disler/claude-code-hooks-multi-agent-observability](https://github.com/disler/claude-code-hooks-multi-agent-observability) | keine Lizenz angegeben, ~1.600 Sterne  | Vorbild der obigen: alle Hook-Events in ein Echtzeit-Dashboard                     | Nein: ohne Lizenz nicht wiederverwendbar; Python                                                             |
| [ccusage](https://github.com/ccusage/ccusage)                                                                               | MIT, sehr verbreitet                   | Liest die lokalen JSONL-Transkripte und berechnet Token-/Kosten-Statistik          | Nein: Kosten, nicht Agentenstatus. Bestätigt aber, dass Transkript-Auswertung üblich ist                     |

Ergebnis: Kein Werkzeug verbindet „Agent aus `.claude/agents`“ mit „seinen Issues/PRs auf
GitHub“. Die Beobachtungs-Dashboards sammeln bewusst alles (Prompts, Befehle, Ausgaben) – genau
das wollen wir aus Datenschutz- und Angriffsflächen-Gründen nicht. Übernehmen wollen wir nur die
**Idee**, Live-Aktivität über Hooks zu erfassen (Phase 2).

### Was Claude Code selbst bereitstellt

1. **Transkripte (JSONL)** unter `~/.claude/projects/<kodierter-pfad>/<session-id>.jsonl`;
   Subagenten in `<session-id>/subagents/agent-<id>.jsonl` plus `agent-<id>.meta.json`
   (lokal geprüft: enthält u. a. `agentType`, `description`, `finished`). Das Format der
   `meta.json` ist **nicht dokumentiert** und kann sich ändern; die Transkripte enthalten
   vollständige Gespräche und Werkzeugausgaben (Dateirechte `0600`). → Nur als Notlösung.
2. **Hooks** ([Doku](https://code.claude.com/docs/en/hooks)): dokumentierte Events u. a.
   `SessionStart`, `SessionEnd`, `SubagentStart`, `SubagentStop`. Alle erhalten `session_id`,
   `transcript_path`, `cwd`, `hook_event_name`; `SubagentStart`/`SubagentStop` zusätzlich
   `agent_id` und `agent_type` (= `name` aus dem Frontmatter), `SubagentStop` außerdem
   `agent_transcript_path` und `last_assistant_message`. Command-Hooks können mit
   `"async": true` im Hintergrund laufen und blockieren dann nichts. → **Beste Quelle für
   Live-Aktivität**, stabil und dokumentiert.
3. **OpenTelemetry** ([Doku](https://code.claude.com/docs/en/monitoring-usage)): Metriken und
   Events über OTLP/Prometheus, aktiviert per Umgebungsvariable `CLAUDE_CODE_ENABLE_TELEMETRY=1`
   (nicht über die Repo-`settings.json` einschaltbar). Eigene Agentennamen werden als `"custom"`
   ausgegeben, solange nicht `OTEL_LOG_TOOL_DETAILS=1` gesetzt ist – das wiederum gibt Befehle
   und Werkzeugparameter preis. Braucht zusätzlich einen OTLP-Collector. → Zu schwer und zu
   gesprächig für unseren Zweck.
4. **Statuszeile** ([Doku](https://code.claude.com/docs/en/statusline)): bekommt JSON zur
   **Haupt**sitzung (Modell, Arbeitsordner, Kosten, Kontext). Läuft nur, solange ein Terminal
   offen ist, und beschreibt Subagenten nicht. → Ungeeignet.
5. **Agent SDK**: zum Bauen eigener Agenten, nicht zum Beobachten laufender interaktiver
   Sitzungen. → Ungeeignet.

### Wie Windows an Daten in WSL kommt

- **Netzwerk:** Ein Server in WSL2 ist im Standardmodus (NAT) von Windows aus unter `localhost`
  erreichbar ([Microsoft: Networking](https://learn.microsoft.com/en-us/windows/wsl/networking));
  im Mirrored-Modus ebenso über `127.0.0.1`. Auf Marcs PC gibt es keine `.wslconfig`, also gilt
  NAT mit Localhost-Weiterleitung. Ein an `127.0.0.1` gebundener Dienst ist damit für Windows
  unter `http://127.0.0.1:<port>` erreichbar, aber nicht für das Heimnetz. (Microsoft spricht
  von „localhost“; wir verwenden trotzdem durchgehend `127.0.0.1`, siehe Entscheidung 4.)
- **Dateisystem:** Windows kann über `\\wsl.localhost\<Distro>\…` (früher `\\wsl$`) Dateien
  lesen. Microsoft rät von Arbeit über Betriebssystemgrenzen hinweg ab
  ([Microsoft: File systems](https://learn.microsoft.com/en-us/windows/wsl/filesystems)); der
  Zugriff ist langsam, Dateiüberwachung ist unzuverlässig, und `gh` müsste auf Windows ein
  zweites Mal angemeldet werden.
- **`wsl.exe <befehl>`:** Windows kann Linux-Befehle starten (gleiche Doku). Gut zum **Starten**
  des Sammeldienstes per Verknüpfung, nicht zum Abfragen im Sekundentakt.

### App-Hülle

Versionen geprüft am 2026-12-07 über die npm-Registry.

| Option                                            | Vorteile                                                                                                                                                                 | Nachteile                                                                                                                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Lokale Web-App + Edge-App-Fenster** (empfohlen) | Nur TypeScript/React (ADR 0001), Server ohne Laufzeit-Abhängigkeiten (`node:http`), läuft dort, wo die Daten liegen; CI auf `windows-latest` unverändert; kein Installer | Kein echtes Fenster-Icon in der Taskleiste ohne Verknüpfung; braucht laufendes WSL; lokaler HTTP-Server muss gegen Browser-Angriffe (DNS-Rebinding, CSRF) gehärtet werden                      |
| Tauri 2 (`@tauri-apps/cli` 2.13.0)                | Kleine native App (WebView2), gutes Sicherheitsmodell                                                                                                                    | Neue Sprache Rust + MSVC Build Tools auf Windows und in CI; App läuft auf Windows, Daten liegen in WSL → braucht trotzdem den Sammeldienst oder `\\wsl.localhost` + zweiten `gh`-Login         |
| Electron (45.6.1)                                 | Reines TypeScript, ausgereift                                                                                                                                            | Groß (eigene Chromium-Kopie), nur die letzten 3 Hauptversionen erhalten Sicherheitsupdates → ständige Updates; gleiche WSL-Datenfrage wie Tauri; Paketierung (electron-builder) und Signierung |

## Entscheidung

1. **Ein neues Paket `apps/agent-dashboard`**, bestehend aus
   - einem **Sammeldienst** (Node.js, nur `node:http`/`node:child_process`/`node:fs`, keine
     Laufzeit-Abhängigkeiten), der in WSL läuft, **nur an `127.0.0.1`** bindet und
     ausschließlich `GET` beantwortet, und
   - einer **Oberfläche** mit React 19 + Vite 8 (Build-Abhängigkeiten), die der Sammeldienst
     als statische Dateien ausliefert.
2. **Datenquellen im Grundgerüst:**
   - Agentenliste: `.claude/agents/*.md` des Repos, Frontmatter-Felder `name`, `description`,
     `model`, `color` (einfacher Zeilen-Parser, keine YAML-Bibliothek; verschachtelte Felder wie
     `hooks` werden ignoriert).
   - GitHub: `gh` als Unterprozess mit festen Argumenten (`execFile`, keine Shell), z. B.
     `gh issue list --state open --limit 200 --json number,title,labels,url,updatedAt` und
     `gh pr list --state open --limit 200 --json number,title,headRefName,isDraft,url,updatedAt,statusCheckRollup`.
     `--limit 200` ist Pflicht: Ohne die Option liefert `gh` nur 30 Einträge, das Dashboard
     würde dann stillschweigend unvollständige Daten zeigen. 200 entspricht der Obergrenze, die
     die Parser in `packages/shared` annehmen.
     Der Dienst liest **nie** `gh`-Konfigurationsdateien und gibt keine Umgebungsvariablen weiter.
   - **Zuordnung PR → Agent:** Branchname nach Repo-Konvention `<typ>/<issue>-<kurzname>` →
     Issue-Nummer → Label `agent:<name>` dieses Issues. Nicht zuordenbare PRs landen in
     „Ohne Agent“. (`closingIssuesReferences` ist in der installierten `gh`-Version 2.46.0
     nicht verfügbar.)
   - **Mehrere `agent:`-Labels:** Ein Issue mit mehreren `agent:`-Labels erscheint bei **jedem**
     dieser Agenten; ein PR, dessen Issue mehrere `agent:`-Labels hat, ebenso. Labels zu
     Agenten, die es in `.claude/agents/` nicht gibt, werden ignoriert; bleibt kein bekannter
     Agent übrig, landet der Eintrag in „Ohne Agent“.
3. **Aktualisierung:** Der Dienst fragt GitHub höchstens alle 60 s ab und puffert das Ergebnis;
   die Oberfläche fragt `GET /api/snapshot` alle 30 s ab. Fehler einer Quelle werden im Snapshot
   gemeldet, die übrigen Daten bleiben sichtbar.
4. **Start:** Ein Befehl `pnpm dashboard` in WSL baut bei Bedarf und startet den Dienst. Für
   Windows gibt es eine Desktop-Verknüpfung (kein Autostart), die über `wsl.exe` den Dienst
   startet und `msedge --app=http://127.0.0.1:<port>` öffnet (Edge ist auf Windows
   vorinstalliert).
   - **Überall `127.0.0.1`, nie `localhost`:** Verknüpfung, Host-Prüfung des Dienstes und Doku
     verwenden einheitlich `http://127.0.0.1:<port>`. `localhost` kann unter Windows zuerst auf
     die IPv6-Adresse `::1` auflösen, der Dienst bindet aber nur an IPv4. Die Host-Prüfung
     akzeptiert genau `127.0.0.1:<port>`.
   - **Läuft der Dienst bereits?** Nicht nur prüfen, ob der Port belegt ist, sondern
     `GET http://127.0.0.1:<port>/api/snapshot` abfragen und prüfen, dass die Antwort JSON mit
     `version === DASHBOARD_SNAPSHOT_VERSION` ist. Nur dann wird das Fenster geöffnet. Antwortet
     ein anderer Dienst auf dem Port, gibt es eine verständliche Meldung (z. B. „Port <port> ist
     von einem anderen Programm belegt“) und es wird nichts geöffnet.
5. **Live-Aktivität (Phase 2, nicht im Grundgerüst, zurückgestellt):** ein kleiner, getesteter Command-Hook
   für `SubagentStart`/`SubagentStop` mit `"async": true`, der **nur Metadaten** (Zeit, Event,
   `agent_type`, `agent_id`, Git-Branch des `cwd`) als eine JSON-Zeile an
   `~/.local/state/cc-setup/agent-activity.jsonl` (Rechte `0600`, Größenlimit mit Rotation)
   anhängt. Keine Prompts, kein `last_assistant_message`, keine Transkriptpfade. Erfordert
   Änderungen an `.claude/settings.json` und `.claude/hooks/` → geschützte Dateien, Marcs
   Freigabe nötig (noch nicht erteilt, siehe „Entscheidungen von Marc“).

## Schnittstelle Sammeldienst ↔ Oberfläche (Vorschlag für `packages/shared`)

Einziger Endpunkt im Grundgerüst: `GET /api/snapshot` → `DashboardSnapshot` als JSON.
Zusätzlich `GET /` und statische Dateien der Oberfläche. Alles andere → `404`/`405`.

```ts
/** Version des Snapshot-Formats; bei inkompatiblen Änderungen erhöhen. */
export const DASHBOARD_SNAPSHOT_VERSION = 1;

/** Ein Agent aus `.claude/agents/<name>.md`. */
export interface AgentInfo {
  /** Frontmatter `name`, z. B. "backend"; Format /^[a-z][a-z0-9-]{0,39}$/ */
  name: string;
  /** Frontmatter `description` (Rolle), auf 500 Zeichen gekürzt */
  description: string;
  model?: string;
  color?: string;
}

/** Zusammengefasster Zustand aller Checks eines PRs. */
export type CheckState = 'success' | 'failure' | 'pending' | 'none';

export interface WorkItem {
  kind: 'issue' | 'pr';
  number: number;
  /** Nicht vertrauenswürdig (öffentliches Repo): nur als Text rendern, auf 300 Zeichen gekürzt */
  title: string;
  /** Muss mit `https://github.com/<repo>/` beginnen, sonst wird der Eintrag verworfen */
  url: string;
  /** Nur PRs */
  isDraft?: boolean;
  /** Issues immer 'none' */
  checks: CheckState;
  /** ISO 8601 */
  updatedAt: string;
}

export interface AgentStatus {
  agent: AgentInfo;
  issues: WorkItem[];
  pullRequests: WorkItem[];
}

export type DataSource = 'agents' | 'github';

export interface SourceError {
  source: DataSource;
  /** Kurze, für Marc verständliche Meldung, ohne Pfade, Tokens oder Rohausgaben */
  message: string;
}

export interface DashboardSnapshot {
  version: typeof DASHBOARD_SNAPSHOT_VERSION;
  /** ISO 8601, Zeitpunkt der letzten erfolgreichen Sammlung */
  generatedAt: string;
  /** "owner/name" */
  repo: string;
  agents: AgentStatus[];
  /** Issues/PRs ohne zuordenbares `agent:`-Label */
  unassigned: WorkItem[];
  errors: SourceError[];
}
```

Dazu reine, getestete Funktionen in `packages/shared` (keine Ein-/Ausgabe):

- `parseAgentFrontmatter(markdown: string): AgentInfo | null`
- `parseGhIssues(json: unknown, repo: string): WorkItem[]` / `parseGhPullRequests(…)` –
  validieren Typ, Größe und Format, verwerfen ungültige Einträge
- `summarizeChecks(rollup: unknown): CheckState`
- `issueNumberFromBranch(branch: string): number | null`
- `buildSnapshot(input): DashboardSnapshot` – ordnet Issues/PRs den Agenten zu; ein Eintrag
  mit mehreren `agent:`-Labels erscheint bei jedem dieser Agenten

Validierung erfolgt mit handgeschriebenen Typwächtern (kein neues Validierungspaket); bei
wachsendem Protokoll kann später eine Bibliothek per eigener ADR eingeführt werden.

**Spätere Erweiterung (Phase 2, nicht Teil des Grundgerüsts):** Falls Marc den
Aktivitäts-Hook freigibt, kommt mit `DASHBOARD_SNAPSHOT_VERSION = 2` ein Typ für laufende
bzw. kürzlich beendete Subagenten hinzu (etwa Agent-ID, Start, Ende, Branch, Issue-Nummer), ein
Feld dafür in `AgentStatus` und die Datenquelle `'activity'` in `DataSource`. Im Grundgerüst
gibt es diese Felder bewusst nicht (keine Abstraktionen auf Vorrat).

## Alternativen

- **Vorhandenes Observability-Dashboard übernehmen** (agents-observe, Agent-Monitor): kein
  GitHub-Bezug, große Angriffsfläche, speichert vollständige Inhalte, teils Docker. Verworfen.
- **Tauri-Desktop-App:** saubere native App, aber Rust-Werkzeugkette auf Windows und in CI,
  zweite Sprache für die Agenten, und das WSL-Datenproblem bleibt. Später möglich: Die
  Oberfläche kann unverändert in Tauri verpackt werden, wenn Marc ein „echtes“ Programm will.
- **Electron:** großes Paket und hoher Update-Aufwand für eine reine Anzeige. Verworfen.
- **App auf Windows liest `\\wsl.localhost` direkt:** langsam, unzuverlässige
  Dateiüberwachung, zweiter `gh`-Login auf Windows. Verworfen.
- **OpenTelemetry für Live-Daten:** Collector nötig, Agentennamen nur mit Detail-Logging
  (Befehle, Parameter) sichtbar. Verworfen.
- **Transkripte/`meta.json` direkt lesen:** undokumentiertes Format, enthält vollständige
  Gespräche. Nur als Rückfall, falls Marc die Hook-Änderung ablehnt.

## Folgen

- Neues Paket `apps/agent-dashboard`; neue Build-Abhängigkeiten `react`, `react-dom`, `vite`,
  `@vitejs/plugin-react` und Typen (im PR zu begründen, `pnpm audit` danach). Der Sammeldienst
  selbst hat keine Laufzeit-Abhängigkeiten.
- Root-`eslint.config.mjs` braucht einen Block für Browser-Dateien (Browser-Globals) –
  keine geschützte Datei. `.github/` bleibt im Grundgerüst unverändert: Turborepo nimmt das
  neue Paket automatisch in `lint`, `typecheck`, `test:coverage` und `build` auf, auch auf
  `windows-latest`.
- Sicherheitsrelevant (Bedrohungsmodell nötig): lokaler HTTP-Server (DNS-Rebinding, CSRF,
  Header), Ausführung von `gh` (Befehlsinjektion, Token-Leck in Fehlermeldungen), Anzeige
  fremder Texte aus dem öffentlichen Repo (XSS), Lesen lokaler Dateien (Pfade, Größen), in
  Phase 2 der Aktivitäts-Hook (geschützte Dateien, Datenschutz).
- **Repo bleibt vorerst öffentlich:** Ein privates Repo würde im GitHub-Free-Tarif Rulesets
  bzw. Pflicht-Checks und CodeQL verlieren. Deshalb gilt weiter: Issue- und PR-Texte können
  von Fremden stammen und sind im Dashboard als nicht vertrauenswürdig zu behandeln (nur als
  Text rendern, Länge begrenzen, URLs prüfen).
- Das Dashboard funktioniert nur, solange WSL läuft; die Verknüpfung startet WSL bei Bedarf.
- Phase 2 (Live-Aktivität) und eine mögliche Tauri-Hülle sind spätere, eigene Issues.

## Umsetzung (Grundgerüst)

Reihenfolge:

1. #8 – Bedrohungsmodell (security)
2. #9 – Gemeinsame Typen und Parser in `packages/shared` (backend)
3. #10 – Sammeldienst in `apps/agent-dashboard` (backend)
4. #11 – Oberfläche mit React + Vite (frontend)
5. #12 – Start per Doppelklick auf Windows, README (devops; ggf. geschützte Dateien)

## Entscheidungen von Marc (2026-12-07)

1. **App-Form – entschieden:** Edge-App-Fenster über eine Verknüpfung, Oberfläche mit
   React + Vite. Ein gut durchdachtes Grundgerüst ist ausdrücklich gewünscht.
2. **Live-Aktivität (Phase 2) – offen, zurückgestellt:** Ob ein Hook in die geschützten
   Regeldateien (`.claude/settings.json`, `.claude/hooks/`) aufgenommen wird, ist nicht
   entschieden. Das Grundgerüst enthält dafür nichts; Phase 2 wird erst nach Marcs
   ausdrücklicher Freigabe als eigenes Issue geplant.
3. **Start – entschieden:** Nur per Verknüpfung auf dem Desktop, kein Autostart.
