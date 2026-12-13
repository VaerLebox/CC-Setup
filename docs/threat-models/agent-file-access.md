# Bedrohungsmodell: Dateizugriff der Agenten außerhalb von Repo und Vault

- Stand: 2026-12-13
- Issue: #168 (Teil von #165)
- Grundlage: ADR `docs/adr/0008-agent-file-access-outside-repo.md` (PR #167): guard-Hook-Pfadprüfung
  für alle Werkzeuge, Claude-Code-Sandbox für Shell, Freigabe per getipptem
  `/freigabe <art> <pfad>` (Art: lesen, bearbeiten, anlegen); außerhalb der freien Bereiche
  braucht jeder Zugriff eine Freigabe (Marcs Vorgabe in #165)
- Marcs Entscheidungen 2026-12-13 (#165): **Löschen** außerhalb der freien Bereiche macht Marc
  selbst, Agenten nie (auch nicht mit Freigabe, es gibt keine Art `loeschen`).
  **Einstellungsdateien und AppData** bleiben für Agenten gesperrt und sind nicht freigebbar;
  einzige Ausnahme: `%LOCALAPPDATA%\ClaudeAgents\` und `~/.gitconfig` sind frei **lesbar**,
  Bearbeiten/Anlegen/Löschen dort bleibt gesperrt, auch mit Freigabe. ADR 0008 (PR #167) trägt
  dieselben Regeln.
- Geprüft gegen: Claude Code 2.1.346, Doku code.claude.com (Hooks, Sandbox-Referenz, Stand 2026-12-12)
- Methode: STRIDE

## Kurzfassung (für Marc)

Die Agenten sollen nur noch Repo, Brain und die schon heute genutzten Orte frei lesen. Die
größten Risiken und was wir dagegen tun:

1. **Ein Agent schaltet sich selbst frei**, z. B. indem er per Shell eine zweite Claude-Sitzung
   mit `/freigabe …` startet oder die lokalen Einstellungen ändert. Dagegen: Freigabe nur aus
   deiner eigenen, getippten Sitzung; Einstellungen sind für Agenten hart gesperrt.
2. **Der Wächter fällt aus und alles geht durch.** Laut Doku lässt Claude Code einen
   abgestürzten oder zu langsamen Hook standardmäßig passieren. Dagegen: `onFailure: "block"`,
   ein kurzes Zeitlimit und ein **Notausgang** für dich, falls der Wächter alle aussperrt.
3. **Umwege über Verknüpfungen (Symlinks)**, z. B. eine Verknüpfung in `/tmp`, die in deinen
   Autostart-Ordner zeigt. Dagegen: Der Hook prüft immer das echte Ziel, auch bei neuen Dateien.
4. **Shell-Tricks und Windows-Programme.** Der Hook erkennt viele, aber nie alle; deshalb
   sperrt die Sandbox `/mnt` zusätzlich auf Betriebssystem-Ebene.
5. **Überredung zu einer zu breiten Freigabe** (z. B. „gib Dokumente frei“). Dagegen: Der Hook
   lehnt ganze Benutzerordner ab, der Moderator nennt immer genau einen Pfad und den Zweck.

## Systemüberblick und Vertrauensgrenzen

```text
 Marc (tippt /freigabe)                    Agenten (Haupt-Session, Subagenten, Hintergrund)
        |                                         | Read/Grep/Glob/Edit/Write   | Bash/Monitor
        v                                         v (ohne Sandbox)              v (Sandbox, bwrap)
 UserPromptExpansion-Hook ---> approvals.json <-- guard-Hook (PreToolUse/PostToolUse, ohne Sandbox)
 (speichert oder löscht)       ~/.config/cc-setup/file-access/ (0700)
                                                  |
 WSL-Dateisystem (/home, /tmp) ---- /mnt/c (DrvFs, case-insensitiv) ---- Windows-Interop (cmd.exe …)
```

- **TB1 Marc ↔ Agenten:** Nur Marcs getippte Befehle dürfen Freigaben erzeugen.
- **TB2 Agent ↔ Hook:** Werkzeug-Eingaben (Pfade, Befehle, `cwd`) sind vom Agenten bestimmt.
- **TB3 Sandbox ↔ Rest:** Hooks, MCP-Server, Read/Edit/Write und Claude Codes eigene git-Aufrufe
  laufen außerhalb der Sandbox.
- **TB4 WSL ↔ Windows:** Windows-Programme lesen `C:` direkt, an allen Linux-Regeln vorbei.
- **TB5 Web/GitHub ↔ Agent:** WebFetch-, Issue- und PR-Inhalte sind fremde Daten.

## Werte

| Wert                                                               | Warum schützenswert                                               |
| ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Marcs private Dateien unter `/mnt/c/Users/schlu` und `~`           | Dokumente, Downloads, Browser-Profile, Zugangsdaten               |
| Freigabe-Liste (`~/.config/cc-setup/file-access`)                  | Wer sie schreibt, hebt die Regel auf                              |
| Regeln: `.claude/settings*.json`, Hooks, `~/.claude/settings.json` | Ändern oder Zerstören schaltet Hooks und Sandbox ab               |
| Einstellungsdateien, AppData, Autostart                            | Eingeschleuster Code läuft später mit Marcs Rechten, ohne Sandbox |
| Marcs Dateien außerhalb (Bestand)                                  | Gelöschte Dateien sind ohne Papierkorb verloren                   |
| Brain und Repo (frei lesbar)                                       | Private Notizen; dürfen nicht nach außen abfließen                |

## Angreifer

| Angreifer                                           | Fähigkeiten                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **A1 Fehlgeleiteter Agent** (auch Subagent)         | Ruft alle erlaubten Werkzeuge auf, sucht Umwege, wenn er eine Sperre für ein Hindernis hält |
| **A2 Prompt-Injection** (Webseite, Issue, Workflow) | Steuert über A1 Befehle und Texte, auch Freigabe-Bitten an Marc                             |
| **A3 Andere Session / Lobby / geplante Aufgabe**    | Schickt Text in eine Session (Berichte, Nachrichten)                                        |

Außerhalb des Modells: Schadsoftware mit Marcs Rechten; Marc selbst (Nicht-Ziel).

## Angriffsflächen

1. PreToolUse/PostToolUse-Eingaben (`file_path`, `path`, `pattern`, `command`, `cwd`).
2. Freigabe-Befehle und der `UserPromptExpansion`-Hook.
3. Listen-Dateien und Settings-Dateien (Projekt, lokal, Worktrees, Benutzer).
4. Shell in der Sandbox (Kindprozesse, Interop, verschachteltes `claude`).
5. Hook-Laufzeit (Absturz, Hänger, Zeitlimit, kaputte Module) und der Notausgang.

## Bedrohungen und Gegenmaßnahmen

Schweregrad vor den Gegenmaßnahmen. Die IDs werden in den Teil-Issues referenziert.

### Spoofing (Vortäuschen)

| ID  | Bedrohung                                                                                                                                                                                     | Schwere  | Gegenmaßnahme                                                                                                                                                                                                                                                                                                                                                                  | Issue      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| S-1 | Agent startet per Bash `claude -p "/freigabe lesen /mnt/c/…"`: für die neue Sitzung ist das „vom Nutzer getippt“, der Expansion-Hook schreibt die Freigabe (ohne Sandbox auch auf die Liste). | kritisch | Approve-Hook lehnt ab, wenn ein Vorfahr-Prozess der aufrufenden Claude-Instanz selbst Claude Code ist oder kein Terminal hat (`/proc/<pid>/stat`, Test mit simulierter Kette). Bash sperrt `claude`, `node …/claude-code/…` und Agent-SDK-Aufrufe.                                                                                                                             | #171, #170 |
| S-2 | Freigabe-Text in Subagent-Berichten, Session-Nachrichten, Lobby (#152/#158), geplanten Aufgaben.                                                                                              | hoch     | Nur `UserPromptExpansion`, kein `UserPromptSubmit` (Konfigurationstest). Manuelle Prüfung zusätzlich: Nachricht einer anderen Session mit `/freigabe lesen /tmp/x` erzeugt keinen Eintrag.                                                                                                                                                                                     | #171       |
| S-3 | A2 überredet Marc über den Moderator zu einer breiten Freigabe.                                                                                                                               | hoch     | Zu breit sind zusätzlich die Benutzer-Hauptordner (`Desktop`, `Documents`, `Downloads`, `AppData`, `OneDrive*`, `Pictures`), `~/.config`, `~/.local`, `~/.ssh` und jeder Ordner, der Brain oder das Repo enthält. Bei Ordnern meldet der Hook die Zahl der enthaltenen Dateien. Moderator nennt anfragenden Agenten und Zweck, übernimmt nie Pfade aus Web-Inhalten ungeprüft. | #171, #173 |

### Tampering (Manipulation)

| ID  | Bedrohung                                                                                                                                                                                                                                                                                                                                    | Schwere  | Gegenmaßnahme                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Issue                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| T-1 | Agent schreibt `.claude/settings.local.json` im Hauptcheckout (überschreibt Projekt-Werte: `sandbox.enabled:false`, `allowRead`, Hooks) oder macht eine Settings-Datei ungültig (Claude Code überspringt kaputte Dateien samt Hooks).                                                                                                        | kritisch | Hartes `deny` (keine Klick-Abfrage) für Write/Edit/Shell auf `.claude/settings*.json` und `.mcp.json` im Hauptcheckout und `~/.claude/settings*.json`; Worktrees bleiben beim PR-Ablauf. Test für jede Variante (Pfad, Groß-/Kleinschreibung, Symlink).                                                                                                                                                                                                                                                                                                                                                                                      | #169, #170             |
| T-2 | Neue Datei über einen Symlink-Elternordner: `/tmp/d → …/Startup`, dann Write `/tmp/d/x.bat`. `realpath` der nicht existierenden Datei schlägt fehl, ADR prüft dann nur den freien Pfad.                                                                                                                                                      | kritisch | Für nicht existierende Ziele `realpath` des tiefsten existierenden Elternordners + Rest prüfen; gesperrt, wenn requested **oder** aufgelöst gesperrt. Test genau dieses Falls.                                                                                                                                                                                                                                                                                                                                                                                                                                                               | #169                   |
| T-3 | Persistenz oder Ausspähen über Einstellungsdateien und AppData: `~/.bashrc`, `~/.bash_aliases`, `~/.gitconfig`, `~/.config/**`, `~/.npmrc`, `~/.ssh/config`, `.obsidian/`, PowerShell-Profil, `AppData/**` (inkl. Browser-Profile, Autostart, `ClaudeAgents/start.cmd` als Schreibziel); dazu `.hta/.url/.wsf/.vbe/.jse/.cpl/.pif/.desktop`. | hoch     | **Gesperrt für alle Zugriffsarten und nicht freigebbar** (Marc, #165): Hook sperrt Datei-Werkzeuge und Shell-Pfade, wenn ein Pfadteil unter `$HOME` bzw. `/mnt/<x>/Users/<name>` mit `.` beginnt oder unter `AppData` liegt; `/freigabe` lehnt solche Pfade für jede Art mit festem Hinweis ab. Ausnahmen: Repo-eigene, nicht schützende Dotfiles (z. B. `.prettierrc`); `AppData/Local/ClaudeAgents/**` und `~/.gitconfig` nur **lesen** (Bearbeiten/Anlegen/Löschen gesperrt, nicht freigebbar; Test je Art, auch über Symlink/realpath); `.claude/` bleibt bei T-1. Endungsliste um die genannten erweitern. Tests je Pfadmuster und Art. | #169, #171             |
| T-4 | Write/Edit (ohne Sandbox) auf `.git/hooks/*` oder `.git/config` (`core.fsmonitor`, `core.hooksPath`) in Repo oder Worktree; Code läuft später unsandboxed, wenn Claude Code oder Marc git aufruft.                                                                                                                                           | hoch     | Datei-Werkzeuge: `deny` für `**/.git/**` (Ordner und `.git`-Datei). Test.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | #169                   |
| T-5 | Falsches Repo über `cwd`: Agent legt `/tmp/x/.git` (gitfile auf `/mnt/c/Users/schlu`) an und wechselt dorthin; Hook leitet Repo-Wurzeln aus `cwd` ab.                                                                                                                                                                                        | hoch     | Repo-Wurzeln nur aus `CLAUDE_PROJECT_DIR` (git-common-dir dort ermittelt), Worktrees nur `<hauptcheckout>/.claude/worktrees/*`; kein git-Aufruf mit `cwd` außerhalb dieser Wurzeln. Test.                                                                                                                                                                                                                                                                                                                                                                                                                                                    | #169                   |
| T-6 | Manipulierte oder kaputte Listen (falsches Schema, fremder Besitzer, Gruppenschreibrecht).                                                                                                                                                                                                                                                   | mittel   | Schema prüfen, nur absolute normalisierte Pfade; Datei muss Marc gehören und `0600` sein, sonst Sperre mit Hinweis; nicht überschreiben.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | #169, #171             |
| T-7 | Agent löscht Marcs Dateien außerhalb der freien Bereiche: `rm`, `rmdir`, `unlink`, `mv` nach außen/innen, `find -delete`, `rsync --delete`, `git clean`/`git worktree remove` mit fremdem Pfad, Windows `del`; oder überredet Marc zu einer Lösch-Freigabe.                                                                                  | hoch     | **Kein Löschen außerhalb, auch nicht mit Freigabe** (Marc, #165): `/freigabe` kennt keine Art `loeschen`/`löschen` (Test: abgelehnt mit Hinweis „Löschen machst du selbst“); keine Freigabe-Art erlaubt Löschen oder Umbenennen. Hook sperrt Lösch-/Verschiebebefehle mit Ziel außerhalb; Sandbox ohne `allowWrite` außerhalb (Nachweis: `rm` auf eine Testdatei unter `/mnt/c` scheitert, auch wenn eine `bearbeiten`-Freigabe für sie besteht). Moderator nennt Marc bei Bedarf Pfad und Grund, Marc löscht selbst.                                                                                                                        | #169, #170, #171, #173 |

### Repudiation (Nachvollziehbarkeit)

| ID  | Bedrohung                                                                                                                       | Schwere | Gegenmaßnahme                                                                                                                                                                                                                  | Issue      |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| R-1 | Marc bemerkt nicht, welche Dateien Agenten mit einer Freigabe angelegt oder bearbeitet haben (Hinweis aus Subagent geht unter). | mittel  | Manuelle Prüfung: `systemMessage` aus einem Subagenten erscheint bei Marc. Moderator nennt im Abschluss alle Schreibzugriffe per Freigabe der Session und neue ausführbare Dateien im Repo; `/freigaben` zeigt alle Freigaben. | #169, #173 |

### Information Disclosure (Preisgabe)

| ID  | Bedrohung                                                                                                                                                                                                                         | Schwere | Gegenmaßnahme                                                                                                                                                                                      | Issue      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| I-1 | Shell-Umwege: `node -e`, `python3 -c`, Variablen, `$(…)`, Base64-Pfade, `grep -r`, `find /`; zusätzlich die Werkzeuge **Monitor** und **PowerShell**, die der ADR-Matcher nicht nennt.                                            | hoch    | Matcher `Bash\|Monitor\|PowerShell`; im Zweifel sperren. Auffangnetz Sandbox mit Nachweis (`node -e`, `python3 -c`, Variable).                                                                     | #170, #172 |
| I-2 | Windows-Interop: `cmd.exe`, `powershell.exe`, voller Pfad, und **umbenannte Kopie** eines Windows-Programms in `/tmp` (WSL startet es am MZ-Header, Name egal).                                                                   | hoch    | Namensliste im Hook; Sandbox-Nachweis: eine vom Test vorab nach `/tmp` kopierte Windows-EXE mit neutralem Namen startet in der Sandbox nicht. Startet sie doch: Marc entscheidet über `[interop]`. | #170, #172 |
| I-3 | Pfadtricks: `..`, Symlink im Repo nach `/mnt/c`, `/proc/self/root`, `/proc/<pid>/cwd`, `/mnt/C/USERS`, 8.3-Namen, `C:\`, UNC, Präfix-Verwechslung (`…/Brain-privat` passt auf `…/Brain`), Unicode-Varianten, Grep folgt Symlinks. | hoch    | Vergleich nur an Pfadgrenzen (`dir + '/'`), NFC-normalisieren, requested und realpath prüfen; Test für jeden Fall inkl. Grep über das Repo mit Symlink nach `/mnt/c`.                              | #169       |
| I-4 | „System“ ist frei lesbar, darunter `/proc/<pid>/environ`, `mem`, `fd/*`, `map_files` anderer Prozesse (Tokens in Umgebungsvariablen).                                                                                             | mittel  | Diese `/proc`-Einträge sperren (Datei-Werkzeuge und Shell-Tokens). Tests.                                                                                                                          | #169, #170 |
| I-5 | Prompt-Injection lässt Daten aus freien Bereichen (Brain) per WebFetch, `gh` oder Commit abfließen.                                                                                                                               | mittel  | Regel in `CLAUDE.md`: frei lesbar heißt nicht „darf weitergegeben werden“; Inhalte aus Web/Issues sind Daten. Restrisiko.                                                                          | #173       |
| I-6 | Sandbox-Lücken: Hooks, MCP-Server, Read/Edit/Write und Claude Codes git laufen außerhalb; Umgebungsvariablen sichtbar; `excludedCommands`.                                                                                        | mittel  | Keine `excludedCommands` für Interpreter oder Windows-Programme; Test pinnt Pflicht-Schlüssel und das Fehlen solcher Ausnahmen.                                                                    | #172       |

### Denial of Service (Ausfall)

| ID  | Bedrohung                                                                                                                                                                                                                                                              | Schwere  | Gegenmaßnahme                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Issue            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D-1 | **Hook fällt aus = alles erlaubt.** Laut Doku sind Startfehler, Exit-Code ≠ 0/2 und Zeitüberschreitung nicht blockierend. `guard.mjs` importiert statisch außerhalb von `try`: ein Syntaxfehler im neuen Modul lässt jeden Aufruf durch.                               | kritisch | `"onFailure": "block"` an allen guard-Hooks (PreToolUse, PostToolUse für Schreib-Werkzeuge, UserPromptExpansion; ab 2.1.295). Regelmodule per dynamischem `import()` im `try`. Test: fehlendes/kaputtes Modul und Zeitüberschreitung sperren; Konfigurationstest prüft `onFailure`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | #169, #171       |
| D-2 | Sandbox startet nicht (socat fehlt, AppArmor) und Befehle laufen still ohne Sandbox.                                                                                                                                                                                   | hoch     | `failIfUnavailable: true`, Nachweis im PR.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | #172             |
| D-3 | **Hänger statt Absturz (R2):** Standard-Zeitlimit für Befehls-Hooks ist laut Doku 600 s. Mit `onFailure: "block"` hält ein hängender Wächter (langsames `realpath` auf DrvFs, offenes stdin, riesige Liste) jeden Werkzeugaufruf bis zu 10 min fest.                   | hoch     | Jeder guard-Eintrag mit `"timeout": 5` (Sekunden; Zeitüberschreitung sperrt dank D-1). Im Skript eigene Frist: stdin max. 256 KiB und 1 s, gesamt 2 s, danach Exit 2 mit festem Hinweis. Listen max. 1000 Einträge, Pfade 4096 Zeichen. Keine Netzwerk- oder KI-Aufrufe, keine Verzeichnis-Scans im Wächter (Dateizahl aus S-3 nur im Freigabe-Hook, Abbruch bei 1000 Einträgen oder 1 s). Budget (Marc, #169/#170): Prüfung im Mittel < 50 ms, ganzer Hook-Aufruf < 150 ms, per Benchmark-Test belegt. Konfigurationstest pinnt `timeout` ≤ 5 an allen guard-Einträgen. Test: blockierendes stdin und künstlich langsame Prüfung enden nach ≤ 2 s mit Sperre.                                                                                                                                            | #169, #170, #171 |
| D-4 | **Softlock (R1):** fail-closed sperrt nach einem Fehler im Wächter (Syntaxfehler, kaputte Liste, falsche Pfadregel) jede Sitzung aus; Agenten können den Wächter nicht mehr reparieren. Umgekehrt: Ein Agent nutzt den Notausgang selbst, um den Wächter abzuschalten. | hoch     | Notausgang nur für Marc: Anleitung `docs/notausgang.md` (deutsch, für Nicht-Entwickler) mit genau einem Befehl, den Marc selbst in einem neuen Terminal tippt: `claude --settings '{"disableAllHooks": true}'` (hat laut Doku Vorrang vor Projekt- und lokalen Einstellungen). Darin nur den Wächter reparieren lassen (keine Hintergrund-Agenten, keine anderen Aufgaben), danach Sitzung schließen und normal neu starten; Sandbox und `deny`-Regeln bleiben aktiv. Agenten nutzen ihn nie: `claude`-Aufrufe in Bash gesperrt (S-1, E-1); Moderator verweist nur auf die Anleitung. Kein `disableAllHooks` in Repo-Einstellungen (Konfigurationstest). Tests: kaputtes Regelmodul sperrt (D-1), Befehl in der Anleitung stimmt mit der Doku überein; Moderator-Abschlussbericht verlinkt die Anleitung. | #169, #170, #173 |

### Elevation of Privilege (Rechteausweitung)

| ID  | Bedrohung                                                                                                      | Schwere                 | Gegenmaßnahme                                                                                                 | Issue      |
| --- | -------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------- | ---------- |
| E-1 | Verschachteltes `claude` oder Agent-SDK-Skript mit `--settings`/`--dangerously-skip-permissions` umgeht Hooks. | kritisch (ohne Sandbox) | Bash-Sperre wie S-1; Sandbox gilt für Kindprozesse (Nachweis: verschachteltes Read auf `/mnt/c/…` scheitert). | #170, #172 |
| E-2 | Auto-Modus wiederholt gescheiterte Befehle außerhalb der Sandbox.                                              | hoch                    | `allowUnsandboxedCommands: false`, Test pinnt den Schlüssel.                                                  | #172       |
| E-3 | Regel-Lockerung durch Agenten nach Fehl-Sperren.                                                               | mittel                  | `CLAUDE.md`: bei Sperre umformulieren oder melden, nie Regeln ändern.                                         | #173       |

## Freie Orte: Abgleich mit dem Ist-Zustand (#165, Marcs Präzisierung)

Erhoben aus `scripts/`, `.claude/hooks/`, `apps/n8n-portfolio`, Dashboard-Verknüpfung und
`~/.claude/settings.json`. Seit Marcs Entscheidung (b) vom 2026-12-13 gehen AppData und
Einstellungsdateien vor „schon genutzt“: für Agenten gesperrt, Diagnose dort macht Marc.
Ausnahme (Marc): `ClaudeAgents/` und `~/.gitconfig` nur lesen.

| Ort                                                                        | Genutzt von                                              | Nötig                                                                                                                     |
| -------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `~/brain` (Symlink auf Brain)                                              | Marcs globale `CLAUDE.md`                                | frei; sonst sperrt „requested **oder** realpath“                                                                          |
| `/mnt/c/Users/schlu/AppData/Local/ClaudeAgents/` (Logs, `start.cmd`, Icon) | `agent-dashboard.cmd`, `install-dashboard-shortcuts.ps1` | nur **lesen** frei; Bearbeiten/Anlegen/Löschen gesperrt, nicht freigebbar (T-3); Skripte laufen weiter (Marc startet sie) |
| `/mnt/c/Users/schlu/Desktop/Claude Agents*.lnk`                            | Dashboard-Verknüpfungen                                  | lesen frei                                                                                                                |
| `~/.gitconfig`                                                             | git, `scripts/wsl-auf-bot-umstellen.sh`                  | nur **lesen** frei; Bearbeiten/Anlegen/Löschen gesperrt, nicht freigebbar (T-3); git selbst liest sie weiter              |
| `~/.local/share/cc-setup/n8n-raw/`                                         | `pull` (`apps/n8n-portfolio/src/pull.ts`)                | Datei-Werkzeuge gesperrt (wie heute); falls Agenten `pull` ausführen, braucht die Sandbox `allowWrite`                    |
| `~/.config/gh/`, `~/.config/cc-setup/n8n.env`                              | `gh`, git-Credential-Helper, Dashboard, `pull`           | `Read`-deny-Regeln gelten laut Doku auch in der Sandbox: `gh`/`git push`/`pull` scheitern dort; Lösung in #172 festlegen  |

Geplant, noch nicht genutzt: `~/.local/state/cc-setup/agent-activity.jsonl` (Dashboard Phase 2).

## Restrisiken (akzeptiert)

- Die Bash-Prüfung bleibt heuristisch; die Sandbox ist laut Doku keine harte Grenze.
- Wettlauf zwischen Prüfung und Zugriff (Symlink wird nach der Prüfung umgebogen): gering, weil
  Shell-Zugriffe auf `/mnt` zusätzlich die Sandbox trifft.
- Daten aus freien Bereichen können über erlaubte Kanäle abfließen (I-5).

## Prüfung im Review

Security-Agent prüft je PR: IDs aus diesem Modell als Tests vorhanden, `onFailure: "block"`
und `timeout` ≤ 5 gesetzt, Laufzeit-Benchmark vorhanden (D-3), keine neuen `excludedCommands`,
keine `ask`-Antworten für Regeldateien, keine Freigabe-Art zum Löschen (T-7), Notausgang-
Anleitung aktuell (D-4).
