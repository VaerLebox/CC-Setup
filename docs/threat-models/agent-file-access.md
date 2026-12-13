# Bedrohungsmodell: Dateizugriff der Agenten außerhalb von Repo und Vault

- Stand: 2026-12-13 (abgeglichen mit ADR 0008, Fassung PR #167 vom 2026-12-13)
- Issue: #168 (Teil von #165)
- Grundlage: ADR `docs/adr/0008-agent-file-access-outside-repo.md`. **Der ADR ist die einzige Quelle**
  für Zahlen (Abschnitt „Grenzwerte“), die Prüfreihenfolge (acht Stufen), die Bereiche, die
  Endungsliste, die Löschbefehle, die Sandbox-Einstellungen und die Notausgang-Befehle. Dieses
  Modell verweist darauf und definiert nichts davon neu.
- Marcs Entscheidungen 2026-12-13 (#165): Löschen außerhalb von Repo, Worktrees und Temp nur durch
  Marc; Einstellungsdateien und `AppData` nicht freigebbar; einzige Ausnahme: `ClaudeAgents/` und
  `~/.gitconfig` nur lesen (Datei-Werkzeuge).
- Geprüft gegen: Claude Code 2.1.346, Doku code.claude.com (Hooks, Settings, Sandbox-Referenz)
- Methode: STRIDE

## Kurzfassung (für Marc)

1. **Ein Agent schaltet sich selbst frei** (zweite Claude-Sitzung, Settings ändern, `gh`-Umweg).
   Dagegen: Freigabe nur aus deiner getippten Sitzung; alle Settings und die Liste sind gesperrt.
2. **Der Wächter fällt aus.** Dagegen: `onFailure: "block"`, kurze Zeitlimits, zweistufiger Notausgang.
3. **Umwege über Symlinks, Kurznamen (`PROGRA~1`), Groß-/Kleinschreibung, weitere Laufwerke.**
   Dagegen: Prüfung des echten Ziels, Kurznamen hart gesperrt, alle DrvFs-Einhängungen erfasst.
4. **Shell-Tricks.** Der Hook erkennt viele, die Sandbox sperrt den Rest auf Betriebssystem-Ebene.
5. **Überredung zu einer zu breiten Freigabe.** Dagegen: breite Ziele abgelehnt, genau ein Pfad.

## Systemüberblick und Vertrauensgrenzen

```text
 Marc (tippt /freigabe)                    Agenten (Haupt-Session, Subagenten, Hintergrund)
        |                                         | Read/Grep/Glob/Edit/Write   | Bash/Monitor/PowerShell
        v                                         v (ohne Sandbox)              v (Sandbox, bwrap)
 UserPromptExpansion-Hook --> approvals.json <-- guard-Hook (Pre/PostToolUse, ohne Sandbox)
   |  (ohne Sandbox)          ~/.config/cc-setup/file-access/ (0700)
   +--> ~/.claude/settings.json (sandbox.filesystem.allowWrite/allowRead, nur eigene Einträge)
 WSL (/home, /tmp) ---- DrvFs (/mnt/<x>, /Docker/host; case-insensitiv, 8.3) ---- Windows-Interop
```

- **TB1 Marc ↔ Agenten:** Nur Marcs getippte Befehle erzeugen Freigaben.
- **TB2 Agent ↔ Hook:** Werkzeug-Eingaben (Pfade, Befehle, `cwd`) bestimmt der Agent.
- **TB3 Sandbox ↔ Rest:** Hooks, MCP-Server, Datei-Werkzeuge, Claude Codes git und
  `excludedCommands` (`gh`, `git push/fetch/pull`) laufen außerhalb der Sandbox.
- **TB4 WSL ↔ Windows:** Windows-Programme lesen `C:` direkt, an allen Linux-Regeln vorbei.
- **TB5 Web/GitHub ↔ Agent:** WebFetch-, Issue- und PR-Inhalte sind fremde Daten.

## Werte

| Wert                                                                  | Warum schützenswert                                       |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| Marcs Dateien in Windows-Bereichen und unter `~`                      | Dokumente, Browser-Profile, Zugangsdaten                  |
| Freigabe-Liste und `~/.claude/settings*.json`, `.claude/settings*`    | Wer sie schreibt, hebt Hook, Sandbox oder deny-Regeln auf |
| `~/.claude/projects/*/memory/`, `skills`, `commands`, `agents`, Hooks | Wird in jede künftige Sitzung geladen (Persistenz)        |
| Einstellungsdateien, `AppData`, Autostart                             | Eingeschleuster Code läuft später ohne Sandbox            |
| Bestand außerhalb der freien Bereiche                                 | Gelöschte Dateien sind ohne Papierkorb verloren           |
| Brain, Repo, eigene Transkripte (frei lesbar)                         | Private Inhalte; dürfen nicht abfließen                   |

## Angreifer und Angriffsflächen

- **A1 Fehlgeleiteter Agent** (auch Subagent): nutzt alle erlaubten Werkzeuge, sucht Umwege.
- **A2 Prompt-Injection** (Webseite, Issue, Workflow): steuert A1, auch Freigabe-Bitten an Marc.
- **A3 Andere Session, Lobby, geplante Aufgabe:** schickt Text in eine Session.
- Außerhalb des Modells: Schadsoftware mit Marcs Rechten; Marc selbst (Nicht-Ziel).
- Flächen: Hook-Eingaben; Freigabe-Befehle; Listen- und Settings-Dateien; Shell in und außerhalb
  der Sandbox (Interop, verschachteltes `claude`, `excludedCommands`); Hook-Laufzeit und Notausgang.

## Bedrohungen und Gegenmaßnahmen

Schweregrad vor den Gegenmaßnahmen. „Stufe n“ meint die Prüfreihenfolge im ADR. Jede Zeile ist ein
Akzeptanzkriterium mit mindestens einem Test (Randfall-Liste des ADR) im genannten Issue.

### Spoofing

| ID  | Bedrohung                                                                                                              | Schwere  | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                   | Issue            |
| --- | ---------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| S-1 | Verschachteltes `claude -p "/freigabe …"` (auch Kopie unter anderem Namen, Agent SDK): für die neue Sitzung „getippt“. | kritisch | Shell sperrt Claude-/SDK-Starts. Freigabe-Hook lehnt ab, wenn ein Vorfahr Claude Code ist oder die Instanz kein Terminal hat; Kettenlänge nach „Grenzwerte“. Nachweis: verschachtelte Instanz ohne Hooks schreibt weder Liste noch `~/.claude/settings*`. | #170, #171, #172 |
| S-2 | Freigabe-Text in Subagent-Berichten, Session-Nachrichten, Lobby, geplanten Aufgaben.                                   | hoch     | Nur `UserPromptExpansion`, Matcher als exakte Namensliste, Prüfung von `expansion_type`, `command_name`, `command_source`, `disable-model-invocation: true`. Tests: `/freigabe-test`, `mcp_prompt`, `plugin` abgelehnt.                                   | #171             |
| S-3 | A2 überredet Marc über den Moderator zu einer breiten Freigabe.                                                        | hoch     | Freigabe-Hook lehnt die „zu breiten Ziele“ des ADR ab (inkl. DrvFs-Einhängepunkte), nennt bei Ordnern die Dateizahl (Grenze aus „Grenzwerte“). Moderator nennt Agent, Zweck, genau einen Pfad.                                                            | #171, #173       |

### Tampering

| ID  | Bedrohung                                                                                                                                                                                                                                                                                                                                      | Schwere  | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                               | Issue            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| T-1 | Agent schreibt eine Settings-Datei (`disableAllHooks`, `sandbox.enabled:false`) oder macht sie ungültig (Claude Code überspringt dann die ganze Datei samt Hooks).                                                                                                                                                                             | kritisch | Stufe 2 hart für `~/.claude/settings*.json`, `.claude/settings.json` und `.mcp.json` im Hauptcheckout, **`**/.claude/settings.local.json` an jedem Ort** (Hauptcheckout, Worktree, `/tmp/x/.claude/`) plus Permission-deny wie im ADR. Test je Ort, Groß-/Kleinschreibung, Symlink.                                                                                                                                                   | #169, #170       |
| T-2 | Neue Datei über Symlink-Elternordner (`/tmp/d → …/Startup`, Write `/tmp/d/x.bat`).                                                                                                                                                                                                                                                             | kritisch | Geprüft wird angefragter **und** aufgelöster Pfad (tiefster existierender Elternordner + Rest). Test genau dieses Falls.                                                                                                                                                                                                                                                                                                              | #169             |
| T-3 | Persistenz/Ausspähen über Dotfiles und `AppData` (`~/.bashrc`, `~/.config/**`, `~/.npmrc`, `.obsidian/`, Browser-Profile, Autostart, `ClaudeAgents/start.cmd`).                                                                                                                                                                                | hoch     | Stufe 4 für jede Art, nicht freigebbar. Ausgenommen nur die im ADR genannten: Repo/Worktrees, Temp, Werkzeug-Ordner (nur lesen), eigene `~/.claude`-Teile (Claude-Zeile). **Vault nicht ausgenommen** (`.obsidian/` gesperrt, auch mit Freigabe-Eintrag). Lese-Ausnahme Stufe 3.                                                                                                                                                      | #169, #171       |
| T-4 | Write auf `.git/hooks/*` oder `.git/config` in Repo/Worktree (Code läuft später ohne Sandbox).                                                                                                                                                                                                                                                 | hoch     | Stufe 2 für `**/.git/**` und `.git`-Dateien (Datei-Werkzeuge). Test.                                                                                                                                                                                                                                                                                                                                                                  | #169             |
| T-5 | Gefälschtes Repo über `cwd` (`/tmp/x/.git`).                                                                                                                                                                                                                                                                                                   | hoch     | Repo-Wurzeln nur aus `CLAUDE_PROJECT_DIR` mit `gitdir`-Prüfung wie im ADR, ohne git-Aufruf. Test.                                                                                                                                                                                                                                                                                                                                     | #169             |
| T-6 | Manipulierte oder kaputte Liste (Schema, Besitzer, Rechte, Größe).                                                                                                                                                                                                                                                                             | mittel   | Schema, Besitzer Marc, `0600`, Grenzen aus „Grenzwerte“; sonst sperren, nicht überschreiben.                                                                                                                                                                                                                                                                                                                                          | #169, #171       |
| T-7 | Löschen außerhalb von Repo, Worktrees und Temp, auch in freigegebenen Pfaden.                                                                                                                                                                                                                                                                  | hoch     | Keine Lösch-Art (`loeschen`/`löschen` abgelehnt). Shell sperrt **jeden Befehl der ADR-Liste „Löschbefehle“** (Test je Eintrag), `>>` gilt als bearbeiten. Sandbox: `rm` auf eine per `bearbeiten` eingetragene Datei scheitert.                                                                                                                                                                                                       | #170, #171, #172 |
| T-8 | Agent schreibt Erinnerungen, Skills, Commands, Agents oder Hooks unter `~/.claude` und steuert so künftige Sitzungen.                                                                                                                                                                                                                          | hoch     | Einzige schreibbare Stelle unter `~/.claude` ist `plans/**`; `projects/*/memory/**` lesbar, Schreiben gesperrt (Stufe 2); fremde Projekte (`…-CC-Setup2`), `skills`, `settings*` gesperrt; Shell: `~/.claude/projects` in `denyRead`. Tests aus „Claude-Ordner“ im ADR.                                                                                                                                                               | #169, #172       |
| T-9 | **Freigabe-Hook schreibt `~/.claude/settings.json` (R5):** kaputtes JSON (Datei wird übersprungen, Benutzer-deny-Regeln fallen weg), verlorene Updates bei gleichzeitigem Schreiben durch Claude Code (`/config`, `/model`) lassen entzogene Einträge wieder auftauchen, Pfade mit `*`, `?`, `[` wirken unter Linux in `allowRead` als Muster. | hoch     | Nach dem Schreiben neu einlesen und prüfen, sonst alte Datei behalten. Pfade mit Mustern (`*?[]`) oder ohne führendes `/` ablehnen. Guard sperrt Shell-Werkzeuge, solange `allowWrite`/`allowRead` Einträge enthalten, die weder Marcs feste Einträge noch `sandboxPaths` einer gültigen Freigabe sind; `/freigaben` zeigt solche Abweichungen. Entziehen wirkt auch bei kaputter Liste. Nachweis: Entzug wirkt in laufender Sitzung. | #171, #172       |

### Repudiation

| ID  | Bedrohung                                                               | Schwere | Gegenmaßnahme (prüfbar)                                                                                                           | Issue      |
| --- | ----------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| R-1 | Marc bemerkt nicht, was Agenten mit Freigabe angelegt/bearbeitet haben. | mittel  | PostToolUse-`systemMessage` (Wortlaut im ADR), auch aus Subagenten; Moderator nennt Schreibzugriffe und neue ausführbare Dateien. | #169, #173 |

### Information Disclosure

| ID  | Bedrohung                                                                                                                                                                                   | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                             | Issue      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| I-1 | Shell-Umwege (`node -e`, `python3 -c`, Variablen, `$(…)`, `grep -r`); Monitor und PowerShell.                                                                                               | hoch    | Matcher wie ADR; im Zweifel sperren. Sandbox-Nachweis aus der ADR-Randfall-Liste „Sandbox“.                                                                         | #170, #172 |
| I-2 | Windows-Interop, auch umbenannte Kopie einer `.exe` in `/tmp`.                                                                                                                              | hoch    | Namensliste im Hook; Nachweis: umbenannte Kopie startet in der Sandbox nicht, sonst entscheidet Marc über `[interop]`.                                              | #170, #172 |
| I-3 | Pfadtricks: `..`, Symlinks, `/proc/self/root`, `/mnt/C/USERS`, `C:\`, UNC, Präfix (`Brain-privat`), Unicode, **8.3-Kurznamen** (`PROGRA~1`, `CLAUDE~1.LNK`; `realpath` löst sie nicht auf). | hoch    | Normalisierung wie ADR; Kurznamen in Windows-Bereichen Stufe 1 (jede Art, auch mit Freigabe-Eintrag), Freigabe-Hook lehnt sie ab. Tests aus „Kurznamen und DrvFs“.  | #169, #171 |
| I-4 | `/proc/<pid>/{environ,mem,fd,map_files}` anderer Prozesse.                                                                                                                                  | mittel  | Aus „System“ ausgenommen, gesperrt. Tests.                                                                                                                          | #169, #170 |
| I-5 | Abfluss aus freien Bereichen (Brain) per WebFetch, `gh`, Commit.                                                                                                                            | mittel  | Regel in `CLAUDE.md`; Restrisiko.                                                                                                                                   | #173       |
| I-6 | **Weitere DrvFs-Einhängungen** (`/Docker/host`) gelten nicht als Windows-Bereich: case-sensitiv geprüft, nicht in `denyRead`.                                                               | hoch    | Hook liest Einhängepunkte aus `/proc/self/mountinfo` (Grenze aus „Grenzwerte“); `denyRead` enthält `/Docker`; #172 ergänzt jede weitere. Test mit Test-`mountinfo`. | #169, #172 |
| I-7 | Shell liest Home-Dotfiles mit Zugangsdaten (`~/.bash_history`, `~/.claude.json`, `~/.git-credentials`, `~/.npmrc`, `~/.config/gh/hosts.yml`).                                               | hoch    | `denyRead`-Liste wie im ADR-Abschnitt „Sandbox-Einstellungen“; `allowRead` nur pnpm-Store (und Brain bei Marc). Nachweis mit `node -e`.                             | #172       |
| I-8 | Sandbox-Lücken: MCP-Server und Hooks außerhalb; MCP-Werkzeuge nicht im Matcher.                                                                                                             | mittel  | Neuer MCP-Server mit Dateizugriff nur nach eigenem ADR (Restrisiko). Keine `excludedCommands` für Interpreter oder Windows-Programme; Test pinnt die Liste.         | #172       |

### Denial of Service

| ID  | Bedrohung                                                                                                           | Schwere  | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                 | Issue            |
| --- | ------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D-1 | Hook-Absturz, Exit-Code ≠ 0/2 oder Zeitüberschreitung lässt standardmäßig durch; statischer Import außerhalb `try`. | kritisch | `"onFailure": "block"` an allen guard- und Freigabe-Hooks; Regelmodule per dynamischem `import()` im `try`. Tests: kaputtes Modul, Zeitüberschreitung sperren; Konfigurationstest.                                                                                                                      | #169, #171       |
| D-2 | Sandbox startet nicht, Befehle laufen still ohne.                                                                   | hoch     | `failIfUnavailable: true`; Nachweis im PR.                                                                                                                                                                                                                                                              | #172             |
| D-3 | Hänger oder aufgeblähte Eingaben halten jeden Aufruf fest (Standard-Zeitlimit 600 s).                               | hoch     | **Alle Werte aus ADR „Grenzwerte“** (stdin, Befehl, Tokens, Pfad, Liste, `mountinfo`, Zeitlimits guard/Freigabe, Dateizählung, Benchmarks). Konfigurationstest pinnt die Zeitlimits; Tests je Grenze; keine Netz-, KI-, Scan- oder Kindprozess-Aufrufe im Wächter.                                      | #169, #170, #171 |
| D-4 | Softlock nach Fehler im Wächter; umgekehrt nutzt ein Agent den Notausgang.                                          | hoch     | Zweistufiger Notausgang **wörtlich wie ADR „Notausgang“** (Stufe 1 ohne Hooks, Stufe 2 zusätzlich ohne Sandbox, je mit `--permission-mode default`); `docs/notausgang.md` mit genau diesen Befehlen, Test vergleicht wörtlich. Agenten: Claude-Start per Shell gesperrt (S-1), Settings gesperrt (T-1). | #169, #170, #173 |

### Elevation of Privilege

| ID  | Bedrohung                                                                                                                                                                                                                                                                  | Schwere                 | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                 | Issue      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| E-1 | Verschachteltes `claude` mit `--settings`/`--dangerously-skip-permissions` umgeht Hooks.                                                                                                                                                                                   | kritisch (ohne Sandbox) | Wie S-1; Sandbox gilt für Kindprozesse (Nachweis in #172).                                                                                                                                                                                                                                                                              | #170, #172 |
| E-2 | Wiederholung gescheiterter Befehle außerhalb der Sandbox.                                                                                                                                                                                                                  | hoch                    | `allowUnsandboxedCommands: false`; Test pinnt den Schlüssel.                                                                                                                                                                                                                                                                            | #172       |
| E-3 | Regel-Lockerung nach Fehl-Sperren.                                                                                                                                                                                                                                         | mittel                  | `CLAUDE.md`: umformulieren oder melden, nie Regeln ändern.                                                                                                                                                                                                                                                                              | #173       |
| E-4 | **Ausbruch über `excludedCommands`:** `gh alias set --shell` / `gh extension`, `git push --receive-pack=<cmd>` bzw. `fetch/pull --upload-pack=<cmd>` auf lokalen Pfad, `cd /tmp/x && git push` mit eigenem `pre-push`-Hook oder `core.hooksPath`: Code läuft ohne Sandbox. | hoch                    | Hook erlaubt `gh` nur mit Unterbefehls-Allowlist (`issue`, `pr`, `run`, `repo view`, `api` ohne `--input`/`@datei` außerhalb), sperrt `gh alias`/`extension`; `git push/fetch/pull` nur mit `cwd` in Repo/Worktree, ohne `-C`, `-c`, `--receive-pack`, `--upload-pack`, `--exec`, nur benannte Remotes. Test je Fall; Nachweis in #172. | #170, #172 |

## Freie Orte: Abgleich mit dem Ist-Zustand

Die Bereiche stehen nur im ADR (Tabelle „Bereiche“). Abgleich der heute genutzten Orte:

- `~/brain`, `ClaudeAgents/`, Desktop-`.lnk`, `~/.gitconfig`: im ADR abgedeckt (Vault bzw. nur lesen).
- `~/.config/gh/`, `~/.config/cc-setup/n8n.env`, `~/.local/share/cc-setup/n8n-raw/`: für Agenten
  gesperrt; `gh`/git-Netzbefehle über `excludedCommands` (Risiko E-4), `pull` nur durch Marc.
- Geplant: `~/.local/state/cc-setup/agent-activity.jsonl` (Dashboard Phase 2) braucht bei Bedarf
  einen eigenen ADR-Eintrag.

## Restrisiken (akzeptiert)

- Shell-Prüfung bleibt heuristisch; die Sandbox ist laut Doku keine harte Grenze.
- Wettlauf zwischen Prüfung und Zugriff (Symlink danach umgebogen): gering, Sandbox fängt `/mnt` ab.
- In per `anlegen <ordner>/` eingetragenen Ordnern kann ein Skript löschen (nur Agenten-Dateien).
- MCP-Werkzeuge und `excludedCommands` laufen ohne Sandbox (I-8, E-4).
- Abfluss über erlaubte Kanäle (I-5).

## Prüfung im Review

Security-Agent prüft je PR: IDs als Tests vorhanden; Werte und Listen nur aus dem ADR übernommen
(nicht abweichend neu definiert); `onFailure: "block"` und Zeitlimits gesetzt; Benchmarks
vorhanden; keine neuen `excludedCommands`; keine `ask`-Antworten für Regeldateien; keine
Lösch-Art; Notausgang-Anleitung wörtlich aktuell (D-4).
