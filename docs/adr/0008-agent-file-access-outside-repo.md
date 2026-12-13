# 0008 – Dateizugriff der Agenten außerhalb von Repo und Vault

- Status: vorgeschlagen (2026-12-12, überarbeitet 2026-12-13)
- Datum: 2026-12-13
- Issue: #165 (Zusammenspiel mit #155 Shell-Schreibzugriffe, #153/#154 Auto-Modus, #158 Lobby-Hook)
- Bedrohungsmodell: `docs/threat-models/agent-file-access.md` (#168); IDs wie `T-2` verweisen darauf
- Geprüft gegen: Claude Code 2.1.346 (installiert), Doku code.claude.com (Hooks, Sandbox-Übersicht,
  -Einrichtung und -Referenz, Stand 2026-12-12), Microsoft-Doku zu `wsl.conf`

## Kurzfassung (für Marc)

- **Zwei Schichten:** (1) Der vorhandene Wächter-Hook prüft künftig bei _jedem_ Dateizugriff
  (Lesen, Suchen, Bearbeiten, Anlegen, Shell-Befehl), ob der Pfad in einem freien Bereich liegt.
  Wenn nicht, bekommt der Agent die Meldung „braucht Marcs ausdrückliche Freigabe per Text“, es
  erscheint keine Klick-Abfrage. (2) Die eingebaute Sandbox von Claude Code sperrt Shell-Befehlen
  zusätzlich auf Betriebssystem-Ebene das Lesen von `C:` (`/mnt`), ausgenommen dein Brain-Ordner.
  Damit greifen auch Umwege wie kleine Node- oder Python-Skripte nicht.
- **Frei bleiben:** Repo mit Worktrees, Brain (auch über `~/brain`), Temp/Scratchpad, Werkzeug-
  Ordner (Node, pnpm, Caches), der Claude-Ordner `~/.claude` und die Orte, die das Setup schon heute
  nutzt (Tabelle unten). Einige davon nur zum Lesen.
- **Alles andere braucht deine Freigabe per Text**, egal ob Lesen, Bearbeiten oder Anlegen (auch
  ausführbare Dateien wie `.exe`, `.ps1`, `.lnk`). Eine bloße Benachrichtigung gibt es nicht mehr.
- **Löschen außerhalb der freien Bereiche machst du selbst.** Agenten dürfen dort nichts löschen,
  auch nicht mit Freigabe. Sie nennen dir, was weg kann, und du löschst es im Explorer oder Terminal.
- **Freigabe:** Der Moderator fragt dich per Text („Agent X möchte `…` anlegen, um …“). Du antwortest
  mit dem getippten Befehl `/freigabe <art> <pfad>`, also `lesen`, `bearbeiten` oder `anlegen`. Die
  Art erlaubt genau die Zugriffe, die dafür nötig sind (wer anlegen darf, darf die neue Datei auch
  schreiben). Nur dieser von dir getippte Befehl wirkt. Agenten können ihn nicht
  auslösen, und die Freigabe-Liste ist für Agenten schreibgeschützt. Zurücknehmen mit
  `/freigabe-entziehen <pfad>`, Überblick mit `/freigaben`.
- **Immer gesperrt** (auch mit Freigabe): Einstellungsdateien (Dotfiles wie `~/.bashrc`, Ordner wie
  `~/.config`) und der Windows-Ordner `AppData`, Autostart- und Programm-Ordner, die Regeln selbst
  (Settings, Hooks, Freigabe-Liste) und `.git`-Interna. Einzige Ausnahme: Agenten dürfen
  `%LOCALAPPDATA%\ClaudeAgents\` (Logs des Dashboards) und `~/.gitconfig` **lesen**. Ändern,
  Anlegen und Löschen bleibt dort gesperrt, auch mit Freigabe. Alles andere in `AppData` und in
  Einstellungsdateien bleibt für jede Zugriffsart gesperrt.
- **Notausgang:** Sperrt der Wächter wegen eines Fehlers alles, startest du selbst eine einzelne
  Sitzung ohne Hooks und lässt ihn darin reparieren (Anleitung `docs/notausgang.md`, siehe
  „Notausgang“). Agenten können diesen Weg nicht nutzen.
- **Schnell:** Der Wächter prüft jeden Werkzeugaufruf ohne Netzwerk, ohne KI und ohne Ordner zu
  durchsuchen, im Mittel unter 50 ms (siehe „Laufzeitgrenzen“).
- **Ausführbare Dateien im Repo** bleiben erlaubt (Review und CI prüfen sie). Der Moderator nennt
  dir neue oder geänderte ausführbare Dateien ausdrücklich in seinem Bericht.
- **Agenten starten keine Windows-Programme.** Desktop-Verknüpfungen, Starts per `cmd.exe`/WSL und
  die n8n-Skripte startest du selbst, außerhalb von Claude Code. Die Regeln gelten nur für Agenten.
- **Für dich zu tun (einmalig):** `sudo apt-get install socat` in WSL (für die Sandbox), die
  geschützten PRs freigeben und in #172 entscheiden, wie `gh` und `git push` in der Sandbox an
  ihren GitHub-Zugang kommen (siehe „Sandbox und Read-deny-Regeln“).

## Kontext

- Claude Code läuft in WSL2 (Ubuntu). DrvFs mountet ganz `C:` unter `/mnt/c`; der Vault liegt unter
  `/mnt/c/Users/schlu/Desktop/Brain`, also mitten im Desktop. `~/brain` ist ein Symlink darauf.
- Heute können Agenten im Auto-Modus (#154) alles lesen, was Marcs Linux-Benutzer lesen kann. Die
  vorhandenen deny-Regeln decken nur Geheimnisse ab (`.env`, Schlüssel, n8n, Credentials, in Marcs
  Benutzer-Settings zusätzlich `~/.config/gh`).
- Der guard-Hook (`.claude/hooks/guard.mjs`, Regeln in `guard-rules.mjs`) läuft heute nur für
  `Bash|Edit|Write|MultiEdit|NotebookEdit`, prüft keine Pfade außerhalb des Repos und hat kein
  `onFailure`. Er importiert seine Regeln statisch außerhalb von `try`.
- Marcs Vorgaben (#165, Kommentare vom 2026-12-12, die jeweils späteren ersetzen frühere):
  - Frei sind Repo, Vault und die Orte, die das Setup bereits heute verwendet, sowie technisch
    nötige Temp- und Werkzeug-Ordner.
  - Außerhalb der freien Bereiche braucht **jeder** Dateizugriff Marcs ausdrückliche Freigabe per
    Text, ohne Klick-Abfrage: Lesen, Bearbeiten, Anlegen (auch ausführbare Dateien).
  - Eine Freigabe nennt Pfad und Art und erlaubt die dafür nötigen Schreibzugriffe auf genau
    diesen Pfad. Sie gilt bis zum Widerruf.
  - Agenten starten keine Windows-Programme und legen nichts in Autostart- oder Programm-Ordnern ab.
  - Ausführbare Dateien im Repo bleiben erlaubt; der Moderator nennt sie Marc ausdrücklich.
  - Kein Softlock durch die Sperre bei Hook-Fehlern: Marc braucht einen dokumentierten Notausgang,
    den er ohne Agenten ausführen kann (Zusatzkriterium in #169).
  - Der Wächter bleibt schnell: Prüfung je Werkzeugaufruf im Mittel unter 50 ms (ohne Node-Start),
    Hook-Aufruf insgesamt unter 150 ms; keine Netzwerkzugriffe, keine KI-Aufrufe, keine
    Verzeichnis-Scans (Zusatzkriterium in #169 und #170).
- Marcs Entscheidungen vom 2026-12-13 (ersetzen die entsprechenden früheren Punkte):
  - **Löschen** außerhalb der freien Bereiche macht Marc selbst. Agenten dürfen es nicht, auch nicht
    mit Freigabe.
  - **Einstellungsdateien und `AppData`** bleiben für Agenten gesperrt; eine Freigabe kann sie nicht
    öffnen.
  - **Einzige Ausnahme, nur Lesen** (Wortlaut in #165): „Agenten dürfen
    %LOCALAPPDATA%\ClaudeAgents\ und die Git-Konfiguration (~/.gitconfig) nur lesen;
    Ändern/Anlegen/Löschen dort gesperrt, auch mit Freigabe. Alles andere in AppData und
    Einstellungsdateien bleibt für jede Zugriffsart gesperrt.“

## Geprüfte Optionen (Befunde aus der aktuellen Doku)

### A) deny-Regeln mit Pfadmustern (`permissions.deny`)

- Absolute Pfade brauchen `//` (`Read(//mnt/c/**)`), `~/` für das Home, ein einfaches `/` verankert
  am Ort der Settings-Datei. Muster folgen gitignore.
- deny schlägt allow, ein allow kann keine Ausnahme aus einem deny schneiden. Ein PreToolUse-Hook
  kann ein deny ebenfalls nicht aufheben.
- Negation `!` gibt es für deny/ask, aber: „Claude Code reads a `!` pattern relative to the current
  directory even when `/`, `~/`, or `//` follows the `!`, so the pattern can't reach a rule anchored
  with one of those prefixes.“ Außerdem kann eine Negation keine Datei in einem als Ganzes
  gesperrten Ordner wieder öffnen.
- Folge: „ganz `/mnt/c` außer Brain“ ist mit deny-Regeln **nicht ausdrückbar**. `Read(//mnt/c/**)`
  würde Brain mitsperren, obwohl Brain in `additionalDirectories` steht.
- deny-Muster sind case-sensitiv, DrvFs ist standardmäßig case-insensitiv (`case=off`):
  `/mnt/c/USERS/...` würde eine Regel für `/mnt/c/Users/...` umgehen.
- `Read`-deny wirkt „best effort“ auf Grep/Glob; in Bash nur bei erkannten Befehlen.
- `Read(path)`-deny-Regeln und `Edit(path)`-Regeln aus allen Settings-Dateien wendet Claude Code
  auch auf Sandbox-Befehle an (Sandbox-Referenz, „Permission rules that change sandbox access“).
  Das hat Folgen für `gh`, `git push` und `pull` (eigener Abschnitt unten).
- Freigaben per deny-Regel hießen: Agenten müssten Settings-Dateien ändern. Ungeeignet.

### B) Pfadprüfung im guard-Hook (PreToolUse) für Datei- und Shell-Werkzeuge

- Ein Hook-`deny` gilt in jedem Modus (auch Auto) und hat Vorrang vor allow-Regeln; der Grund
  (`permissionDecisionReason`) geht als Text an den Agenten, ohne Klick-Abfrage.
- Hooks laufen auch in Subagenten (`agent_type` im Input) und außerhalb der Sandbox, dürfen also
  die Freigabe-Liste außerhalb des Repos lesen.
- Standardmäßig lässt Claude Code einen Hook, der nicht startet, mit Exit-Code ≠ 0/2 endet oder
  das Zeitlimit überschreitet, **passieren**. Erst `"onFailure": "block"` (ab 2.1.295) sperrt dann
  (Doku „Block the action when a hook fails“). Ohne diese Einstellung wäre ein Syntaxfehler im
  Regelmodul ein offenes Tor (D-1).
- Volle Kontrolle über Logik: Standardsperre mit erlaubten Präfixen (robust gegen Groß-/
  Kleinschreibung, 8.3-Kurznamen, Symlinks), Freigabe-Liste nach Art, Meldungstext.
- Grenze: Shell-Befehle lassen sich nur heuristisch prüfen (Variablen, `node -e`, `python -c`,
  `grep -r .`). Für Shell reicht der Hook allein daher nicht.

### C) Claude-Code-Sandbox (bubblewrap) mit Dateisystem-Regeln für Shell

- Läuft auf WSL2. Braucht `bubblewrap` (vorhanden: `/usr/bin/bwrap`) und `socat` (fehlt derzeit).
- `sandbox.filesystem.denyRead` sperrt Pfade auf Betriebssystem-Ebene, `allowRead` öffnet darin
  wieder. Einträge werden über alle Settings-Dateien zusammengeführt.
- Gilt für die Werkzeuge Bash, PowerShell und Monitor, für alle Kindprozesse und für Subagenten.
  Gilt **nicht** für Read/Edit/Write, Hooks, MCP-Server und Claude Codes eigene git-Aufrufe.
- Doku-Warnung: „Bash sandboxing isn't a security boundary“, vor allem wegen des Wiederholens
  außerhalb der Sandbox. `allowUnsandboxedCommands: false` schaltet das ab (strikter Modus);
  `excludedCommands` laufen aber auch dann außerhalb. `failIfUnavailable: true` verhindert stilles
  Weiterlaufen ohne Sandbox.
- Standard: Sandbox-Befehle schreiben nur im Arbeitsordner, Temp und `additionalDirectories`;
  Schreiben in `.git/hooks`, `.git/config`, `.claude`-Settings und `.mcp.json` scheitert ohnehin.
- Netzwerk läuft über einen Proxy; im Auto-Modus entscheidet der Klassifizierer über neue Hosts.
- `permissions.blockReadsOutsideWorkingDirectories` (ab 2.1.257): „No allow rule lets Claude's file
  tools through either block“, ein Hook kann es also nicht für einzelne freigegebene Dateien
  öffnen; Freigaben gingen nur ordnerweise über `/add-dir`, ohne Unterscheidung nach Art. Mit
  Sandbox sperrt es Werkzeug-Ordner wie `~/.nvm` (Node). Verworfen.

### D) WSL-Automount und -Interop in `/etc/wsl.conf` abschalten

- `[automount] enabled=false` mountet keine Laufwerke mehr; `[interop] enabled=false` verhindert das
  Starten von Windows-Programmen.
- Folgen: Brain liegt auf `C:` (müsste per fstab eingehängt werden), `cmd.exe`/`powershell.exe`
  fehlen, die Desktop-Verknüpfungen und Marcs eigene WSL-Nutzung wären betroffen. Wirkt für Marc
  selbst (Nicht-Ziel), braucht `sudo` und `wsl --shutdown`. Verworfen; nur Rückfallebene, falls
  der Nachweis in #172 zeigt, dass umbenannte Windows-Programme aus der Sandbox starten (I-2).

## Entscheidung

**B + C:** Der guard-Hook ist die zentrale, testbare Regel für alle Werkzeuge und liefert Meldung,
Freigabe-Logik und Hinweise. Die Sandbox ist das Auffangnetz auf Betriebssystem-Ebene für Shell-
Befehle. deny-Regeln bleiben nur für Geheimnisse und für den Schreibschutz der Freigabe-Liste;
`wsl.conf` bleibt unverändert.

### Pfade normalisieren

Vor jeder Prüfung: `\` → `/`, `C:\…`/`C:/…` → `/mnt/c/…`, `~` → `$HOME`, relativ → gegen `cwd`
aufgelöst, `..` entfernt (`path.resolve`), Unicode NFC. Danach wird zusätzlich der aufgelöste Pfad
geprüft: bei existierenden Pfaden `realpath`, bei nicht existierenden `realpath` des tiefsten
existierenden Elternordners plus der Rest (T-2). Gesperrt ist, wenn **einer** der beiden Pfade
gesperrt ist. Präfixe werden nur an Pfadgrenzen verglichen (`dir + '/'`, sonst passt `…/Brain-privat`
auf `…/Brain`). Unter `/mnt/<laufwerk>/` wird case-insensitiv verglichen. UNC-Pfade (`\\server\…`,
`\\wsl$\…`, `\\wsl.localhost\…`, `\\?\…`) sind immer gesperrt.

**Repo-Wurzeln** werden nur aus `CLAUDE_PROJECT_DIR` abgeleitet, ohne git-Aufruf (Laufzeit, siehe
unten): Ist `<CLAUDE_PROJECT_DIR>/.git` ein Ordner, ist `CLAUDE_PROJECT_DIR` der Hauptcheckout. Ist
es eine Datei (Worktree), liest der Hook die Zeile `gitdir: <pfad>` und akzeptiert sie nur, wenn sie
auf `<hauptcheckout>/.git/worktrees/<name>` zeigt und `CLAUDE_PROJECT_DIR` selbst unter
`<hauptcheckout>/.claude/worktrees/` liegt; sonst sperren. Worktrees gelten nur unter
`<hauptcheckout>/.claude/worktrees/*`. Andere `.git`-Ordner (zum Beispiel ein gefälschtes
`/tmp/x/.git`) werden nie ausgewertet und erzeugen kein „Repo“ (T-5).

### Bereiche

Zugriffsarten: **lesen** (Read, Grep, Glob, Shell-Token), **bearbeiten** (Edit, MultiEdit,
NotebookEdit, Write auf eine bestehende Datei), **anlegen** (Write auf eine nicht existierende
Datei), **löschen** (nur per Shell, `rm`/`rmdir`/`unlink`/`mv` als Quelle/`find -delete` usw.).
Löschen ist für Agenten nur in Repo, Worktrees und Temp erlaubt. Außerhalb davon gibt es dafür
**keine Freigabe-Art**: Marc löscht selbst (Entscheidung 2026-12-13). Der Agent nennt ihm dazu den
Pfad und den Grund in seinem Bericht.

| Bereich                      | Pfade                                                                                                                                       | Lesen                   | Bearbeiten / Anlegen                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| Repo                         | Hauptcheckout und `<hauptcheckout>/.claude/worktrees/*` (siehe oben)                                                                        | frei                    | frei, auch ausführbare Dateien (bestehende Regeln für geschützte Dateien; Ausnahmen unter „Immer gesperrt“) |
| Vault                        | `permissions.additionalDirectories` aus `~/.claude/settings.json` (heute nur Brain, nur lesend ausgewertet) und der Symlink `~/brain`       | frei                    | frei; ausführbare Dateien nur mit Freigabe                                                                  |
| Temp                         | `/tmp`, `$TMPDIR`, Scratchpad `/tmp/claude-<uid>/…`                                                                                         | frei                    | frei; ausführbare Dateien nur mit Freigabe                                                                  |
| Werkzeuge                    | `~/.nvm`, `~/.cache`, `~/.npm`, `~/.local/share/pnpm`, `~/.local/state/pnpm`                                                                | frei                    | gesperrt                                                                                                    |
| Claude                       | `~/.claude/**` (Credentials bleiben per deny gesperrt)                                                                                      | frei                    | nur `~/.claude/projects/**`, `~/.claude/plans/**`                                                           |
| Lese-Ausnahme (Marc)         | `/mnt/<x>/Users/*/AppData/Local/ClaudeAgents/**` (Logs, `start.cmd`, Icon) und `~/.gitconfig`, sonst nichts in `AppData` oder Einstellungen | frei                    | gesperrt, auch mit Freigabe (`start.cmd` läuft bei jedem Dashboard-Start, `.gitconfig` steuert git)         |
| Schon genutzt, nur lesen     | `/mnt/<x>/Users/*/Desktop/Claude Agents*.lnk`                                                                                               | frei                    | gesperrt, auch mit Freigabe                                                                                 |
| Schon genutzt, nur Programme | `~/.config/gh/` (`gh`, git-Credential-Helper), `~/.config/cc-setup/n8n.env`, `~/.local/share/cc-setup/n8n-raw/` (`pull`)                    | gesperrt (Geheimnis)    | gesperrt; Zugriff nur durch die Programme selbst, siehe „Sandbox und Read-deny-Regeln“                      |
| System                       | alles außerhalb von `$HOME`, `/home`, `/root`, `/mnt`, `/media`, `/run/media`, `/srv`, ohne `/proc/<pid>/{environ,mem,fd,map_files}` (I-4)  | frei                    | gesperrt                                                                                                    |
| Einstellungen                | Dotfiles und Dot-Ordner unter `$HOME` und `/mnt/<x>/Users/<name>/`, alles unter `/mnt/<x>/Users/<name>/AppData/` (Details unten)            | gesperrt, ohne Freigabe | gesperrt, ohne Freigabe                                                                                     |
| Freigegeben                  | Einträge in `approvals.json`                                                                                                                | je nach Art             | je nach Art (siehe „Freigabe-Arten“)                                                                        |
| Rest                         | alles andere unter `$HOME`, `/home`, `/root`, `/mnt`, `/media`, `/run/media`, `/srv`                                                        | gesperrt (Freigabe)     | gesperrt (Freigabe)                                                                                         |

Reihenfolge der Prüfung (die erste passende Stufe entscheidet):

1. Geheimnisse (deny-Regeln, Zeile „nur Programme“): gesperrt für jede Art.
2. „Immer gesperrt“ (siehe unten): Bearbeiten, Anlegen und Löschen gesperrt, auch mit Freigabe.
   Dazu gehören alle Einstellungen, ganz `AppData`, ClaudeAgents, `~/.gitconfig` und die
   Verknüpfungen.
3. Lese-Ausnahme: Lesen von `AppData/Local/ClaudeAgents/**` und `~/.gitconfig` ist frei. Das sind
   die einzigen Ausnahmen innerhalb von `AppData` und Einstellungen.
4. Einstellungen: alles Übrige darin ist für jede Art gesperrt; Freigabe-Einträge zählen hier nicht.
5. Freie Zeilen (Repo, Vault, Temp, Werkzeuge, Claude, Verknüpfungen, System) im dort genannten
   Umfang.
6. Freigaben aus `approvals.json`.
7. Rest: gesperrt, Meldung „braucht Marcs Freigabe“.

Weil Stufe 4 vor Stufe 5 kommt, ist zum Beispiel `.obsidian/` im Vault gesperrt, obwohl der Vault
sonst frei ist. Die Zeilen Werkzeuge
und Claude sind keine Einstellungsdateien, sondern Programm- und Cache-Ordner bzw. der Arbeitsordner
von Claude Code; sie sind abschließend aufgezählt und fallen deshalb nicht unter Stufe 4. Löschen
ist in keiner Zeile außer Repo und Temp erlaubt.

Im Code steht der Windows-Benutzername nicht (`*`), damit keine persönlichen Pfade ins Repo kommen;
die beiden Einträge sind nur lesbar und damit harmlos für andere Benutzerordner.

**Ausführbare Dateien** (Endungen `.exe`, `.com`, `.bat`, `.cmd`, `.ps1`, `.psm1`, `.vbs`, `.vbe`,
`.js`, `.jse`, `.wsf`, `.hta`, `.lnk`, `.url`, `.scr`, `.cpl`, `.pif`, `.msi`, `.reg`, `.sh`,
`.desktop`): außerhalb von Repo und Worktrees nur mit Freigabe `anlegen` bzw. `bearbeiten`, auch in
Temp und Vault. Die Antwort auf eine solche Freigabe enthält den Zusatz „ausführbare Datei“.

**Einstellungen: für Agenten gesperrt, keine Freigabe möglich** (Lesen, Bearbeiten, Anlegen;
Entscheidung 2026-12-13). Gemeint ist außerhalb von Repo, Worktrees und Temp unter `$HOME` und
`/mnt/<x>/Users/<name>/` jeder Pfad, bei dem ein Teil unterhalb dieser Wurzel mit `.` beginnt
(`~/.bashrc`, `~/.bash_aliases`, `~/.npmrc`, `~/.ssh`, `~/.config/**`, `~/.local/**`, auch
`.obsidian/` im Vault) sowie alles unter `AppData` (T-3), ausgenommen die abschließend
aufgezählten Werkzeug- und Claude-Ordner der Tabelle. Einzige Ausnahme innerhalb von Einstellungen
und `AppData` ist das Lesen von `AppData/Local/ClaudeAgents/**` und `~/.gitconfig`; Ändern,
Anlegen und Löschen bleibt dort gesperrt. Der Freigabe-Hook lehnt `/freigabe` für alle diese Pfade
(auch ClaudeAgents und `~/.gitconfig`) mit dem Hinweis ab, dass Marc Einstellungen selbst ändert.

**Immer gesperrt** zum Bearbeiten, Anlegen und Löschen, auch mit Freigabe (Schutz vor dauerhaft
eingeschleustem Code und vor dem Abschalten der Regeln):

- Windows-Autostart (`…/AppData/Roaming/Microsoft/Windows/Start Menu/**`,
  `/mnt/<x>/ProgramData/Microsoft/Windows/Start Menu/**`) und Programm-Ordner
  (`/mnt/<x>/Program Files*/**`, `/mnt/<x>/ProgramData/**`, `/mnt/<x>/Windows/**`)
- `~/.config/autostart/**`, `~/.config/systemd/**`, `~/.local/bin/**`, `~/bin/**`,
  Shell-Startdateien (`~/.bashrc`, `~/.profile`, `~/.bash_profile`, `~/.zshrc`)
- Alle Einstellungen (siehe oben). Schreibende Ausnahmen nur `~/.claude/projects/**` und
  `~/.claude/plans/**`.
- `~/.claude/settings*.json`, `~/.claude/{commands,agents,skills,hooks}/**`,
  `~/.config/cc-setup/file-access/**`
- `.claude/settings*.json` und `.mcp.json` im Hauptcheckout: hartes `deny`, keine Klick-Abfrage
  (T-1). In Worktrees bleibt es beim bestehenden PR-Ablauf.
- `**/.git/**` und `.git`-Dateien in Repo und Worktrees für Datei-Werkzeuge (T-4); git selbst
  schreibt dort weiter.
- Die schon genutzten Orte aus der Tabelle (ClaudeAgents, Verknüpfungen, `~/.gitconfig`).

### Werkzeuge im Hook

- **Matcher** PreToolUse: `Read|Grep|Glob|Edit|Write|MultiEdit|NotebookEdit|Bash|Monitor|PowerShell`,
  PostToolUse: `Write|Edit|MultiEdit|NotebookEdit`. Alle guard-Hooks mit `"onFailure": "block"` und
  `"timeout": 5` (Sekunden; Standard wären 600). Ein hängender Wächter sperrt so nach 5 s, statt
  die Sitzung zehn Minuten aufzuhalten.
- **Read:** `file_path`. **Grep:** `path` (Standard `cwd`) und ein absolutes `glob`. **Glob:**
  `path` und `pattern`, falls absolut.
- **Edit, MultiEdit, NotebookEdit:** „bearbeiten“. **Write:** existiert die Datei, „bearbeiten“,
  sonst „anlegen“.
- **Bash, Monitor, PowerShell (best effort, Auffangnetz ist die Sandbox):** Pfad-Tokens erkennen
  (absolut, `~`, `./`, `../`, `C:\`, `C:/`, UNC, Umleitungsziele `>`/`>>`/`<`, `VAR=/pfad`,
  `--opt=/pfad`), `cd` innerhalb des Befehls nachverfolgen, jedes Token prüfen; `$(…)`, Backticks,
  `eval` und Base64-Dekodierung in Pfaden im Zweifel sperren. Per Shell gilt nur, was ohne Freigabe
  frei ist; freigegebene Pfade liest oder schreibt ein Agent mit den Datei-Werkzeugen (die Sandbox
  kennt die Freigaben nicht).
- **Windows-Programme** sind für Agenten gesperrt, mit eigener Meldung: `*.exe`, `cmd`,
  `powershell`, `pwsh`, `wsl`, `explorer`, `wslview`, `wslpath`-Umwege, `rundll32`, `reg`,
  `schtasks`, `/init`, auch mit vollem Pfad und in Verkettungen. Sie lesen Windows-Pfade direkt und
  umgehen alle Linux-Regeln. Umbenannte Kopien fängt nur die Sandbox ab (I-2).
- **Claude Code selbst** ist per Shell gesperrt: `claude`, voller Pfad, `node …/claude-code/…`,
  `node …/claude-agent-sdk/…` (S-1, E-1).
- **Hinweis (R-1):** Schreibt ein Agent mit einer Freigabe außerhalb der freien Bereiche, gibt der
  PostToolUse-Hook `systemMessage` aus
  (`Hinweis für Marc: Agent <agent_type> hat <pfad> angelegt|bearbeitet (Freigabe <art>).`).
- Die Pfadlogik liegt in einem eigenen Modul (`.claude/hooks/file-access-rules.mjs`), damit sie
  unabhängig von #155 (`guard-rules.mjs`) getestet und gemerged werden kann. `guard.mjs` lädt beide
  Regelsätze per dynamischem `import()` **innerhalb** von `try` und sperrt bei jedem Fehler; die
  erste Sperre gewinnt. Unlesbare oder kaputte Listen: sperren mit Hinweis auf die Ursache, nicht
  überschreiben.

### Laufzeitgrenzen für den Wächter-Hook

Der Wächter läuft bei jedem Werkzeugaufruf und muss deshalb schnell bleiben (Zusatzkriterium Marc,
#169/#170):

- **Budget:** Prüfung (`checkFileAccess` plus Shell-Prüfung, ohne Node-Start) im Mittel unter
  **50 ms** je Aufruf; der ganze Hook-Aufruf (Prozessstart bis Antwort) unter **150 ms**. Belegt per
  Test bzw. Benchmark in #169 (Datei-Werkzeuge) und #170 (Shell), mit realistischen Eingaben
  (langer Bash-Befehl, Liste mit 1000 Freigaben).
- **Verboten im Wächter:** Netzwerkzugriffe, KI-Aufrufe, Verzeichnis-Scans (kein `readdir`, kein
  rekursives Durchlaufen, kein Glob-Auflösen) und Kindprozesse (auch kein `git`). Erlaubt sind nur
  Zugriffe auf einzelne, bekannte Pfade: `realpath`/`lstat` auf den geprüften Pfad und seine
  Elternordner, Lesen von `approvals.json`, `~/.claude/settings.json` (`additionalDirectories`) und
  `<CLAUDE_PROJECT_DIR>/.git`.
- **Größen begrenzen statt auf die Zeit hoffen:** Bash-Befehle über 64 KiB, mehr als 200
  Pfad-Tokens oder Pfade über 4096 Zeichen sperren sofort mit eigener Meldung; `approvals.json` über
  1 MiB oder mit mehr als 1000 Einträgen gilt als kaputt (sperren). Alle regulären Ausdrücke sind
  verankert und ohne verschachtelte Wiederholungen (kein ReDoS).
- **Zeitlimit:** `"timeout": 5` plus `"onFailure": "block"` (siehe oben). Überschreitet der Hook das
  Limit, wird gesperrt, nicht durchgelassen.
- Der Freigabe-Hook (#171) läuft nur bei Marcs getipptem Befehl und darf mehr: die Prozesskette
  über `/proc` lesen und bei Ordner-Freigaben die enthaltenen Dateien zählen, aber höchstens
  10 000 Einträge; danach bricht er ab und nennt „mehr als 10 000“.

### Notausgang bei gesperrtem Wächter

Weil der Wächter bei jedem Fehler sperrt (`onFailure: "block"`), könnte ein Fehler im Regelmodul
alle Werkzeuge blockieren, auch die, mit denen ein Agent den Fehler beheben würde (Softlock).
Dafür gibt es einen Notausgang, den nur Marc selbst ausführt (Zusatzkriterium Marc, #169):

1. Marc beendet die festgefahrene Sitzung und öffnet ein eigenes WSL-Terminal im Repo.
2. Er startet **eine einzelne** Sitzung ohne Hooks und mit Rückfrage bei jeder Aktion:
   `claude --settings '{"disableAllHooks": true}' --permission-mode default`
   Laut Doku (Hooks, „Disable or remove hooks“) gilt `--settings` nur für diese eine Sitzung und hat
   Vorrang vor Projekt- und lokalen Einstellungen. Deny-Regeln und Sandbox bleiben aktiv.
3. Darin lässt er den Wächter reparieren (Fehler in `.claude/hooks/` beheben, Tests laufen lassen,
   PR wie üblich), beendet die Sitzung und startet danach wieder normal.

Hängt das Problem an der Sandbox (zum Beispiel fehlt `socat` und `failIfUnavailable` bricht ab),
nennt die Anleitung als zweite Stufe
`claude --settings '{"disableAllHooks": true, "sandbox": {"enabled": false}}' --permission-mode default`.

Festlegungen:

- Anleitung `docs/notausgang.md` auf Deutsch für Nicht-Entwickler (#169), mit genau diesen Befehlen
  zum Kopieren und dem Hinweis, die Sitzung nur zur Reparatur zu nutzen. Der Moderator verlinkt sie
  in seinem Abschlussbericht und nennt sie, sobald ein Agent meldet, dass der Wächter wegen eines
  Fehlers sperrt.
- Ein Test in #169 belegt: Syntaxfehler oder Absturz im Regelmodul sperren Werkzeugaufrufe
  (fail-closed), und der Befehl in der Anleitung stimmt mit der Doku überein (Schlüssel
  `disableAllHooks`, Flag `--settings`).
- **Agenten können den Notausgang nicht nutzen:** Der Start von Claude Code per Shell ist gesperrt
  (S-1, #170), und die Settings-Dateien im Hauptcheckout und in `~/.claude` sind hart gesperrt
  (T-1), sodass kein Agent `disableAllHooks` eintragen kann. Der Notausgang wirkt nur über Marcs
  eigenes Terminal.

### Sandbox-Einstellungen (Vorschlag)

Projekt `.claude/settings.json` (versioniert, geschützt):

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "filesystem": { "denyRead": ["/mnt", "/media", "/srv"] }
  }
}
```

Marcs `~/.claude/settings.json` (persönlicher Pfad, nicht ins Repo; Marc trägt es ein):

```json
{
  "sandbox": { "filesystem": { "allowRead": ["/mnt/c/Users/schlu/Desktop/Brain"] } }
}
```

`allowRead` öffnet Brain innerhalb des gesperrten `/mnt` wieder. Netzwerk-Hosts
(`sandbox.network.allowedDomains`) und nötige `allowWrite`-Ordner (pnpm-Store) legt #172 fest.
Keine `excludedCommands` für Interpreter oder Windows-Programme (I-6).

### Sandbox und Read-deny-Regeln: Folgen für `gh`, `git push` und `pull`

`Read(path)`-deny-Regeln gelten auch für Sandbox-Befehle. Heute betrifft das:

- `Read(~/.config/gh/**)` (Marcs Benutzer-Settings): `gh` liest dort sein Token, und `git push`/
  `git fetch`/`git pull` über HTTPS nutzen `gh` als Credential-Helper. In der Sandbox scheitern
  damit `gh issue/pr/api`, `git push` und das Holen von Änderungen.
- `Read(~/.config/cc-setup/n8n.env)` und `Read(~/.local/share/cc-setup/n8n-raw/**)`: `pull`
  (`apps/n8n-portfolio`) scheitert in der Sandbox; es bräuchte außerdem `allowWrite` für `n8n-raw/`.

Entscheidung in #172 nach Erprobung, mit Marc (sie ändert seine Benutzer-Settings):

1. **Bevorzugt:** `Read(~/.config/gh/**)` aus Marcs Permission-deny entfernen. Die Datei-Werkzeuge
   bleiben trotzdem gesperrt, weil `~/.config/gh` kein freier Bereich ist und der Freigabe-Hook
   diesen Pfad als Geheimnis ablehnt. `gh` und git bleiben in der Sandbox; Netzwerk nur zu den
   GitHub-Hosts. Restrisiko: ein Sandbox-Befehl kann das Token lesen und an GitHub senden (so ist
   es in Claude Code ohnehin Standard: „Credentials for … the GitHub CLI, Git over HTTPS … stay
   readable“).
2. **Alternative:** `excludedCommands` eng für `gh *`, `git push *`, `git fetch *`, `git pull *`.
   Diese laufen dann ohne Sandbox (auch im strikten Modus), nur noch vom Hook geprüft; git-Hooks
   laufen dabei ebenfalls ohne Sandbox. Größere Angriffsfläche.

`pull` bleibt Marcs Befehl im eigenen Terminal; Agenten führen es nicht aus. Braucht ein Agent es
später, ist das eine eigene Entscheidung (dann eng `allowWrite` für `n8n-raw/` und eine Lösung für
`n8n.env`, ohne die Sperre der Datei-Werkzeuge aufzuheben).

## Freigabe-Arten

| Befehl                        | Ziel                                                    | Erlaubt danach                                                                    |
| ----------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `/freigabe lesen <pfad>`      | existierende Datei oder Ordner (rekursiv)               | Read, Grep, Glob                                                                  |
| `/freigabe bearbeiten <pfad>` | existierende Datei oder Ordner (rekursiv)               | lesen und bestehende Dateien bearbeiten (Edit, Write); kein Anlegen neuer Dateien |
| `/freigabe anlegen <pfad>`    | noch nicht existierende Datei; Elternordner existiert   | diese eine Datei anlegen, danach lesen und bearbeiten                             |
| `/freigabe anlegen <pfad>/`   | noch nicht existierender Ordner; Elternordner existiert | Dateien in diesem neuen Ordner anlegen, lesen und bearbeiten                      |

- Pfad in Linux- oder Windows-Schreibweise.
- **Keine Freigabe-Art zum Löschen.** Löschen außerhalb von Repo, Worktrees und Temp macht Marc
  selbst (Entscheidung 2026-12-13). `/freigabe loeschen …` und `/freigabe löschen …` lehnt der Hook
  mit diesem Hinweis ab. Auch eine `bearbeiten`- oder `anlegen`-Freigabe erlaubt kein Löschen; die
  Shell-Prüfung sperrt Löschbefehle außerhalb von Repo, Worktrees und Temp immer.
- Freigaben gelten bis zum Widerruf (`/freigabe-entziehen <pfad>` entfernt alle Arten für den Pfad).

## Ablauf „Marc gibt per Text frei“

1. Ein Agent greift auf einen gesperrten Pfad zu. Der Hook antwortet mit `deny` und dem Text:
   `Zugriff (<art>) auf <pfad> gesperrt: braucht Marcs ausdrückliche Freigabe per Text. Versuche
keinen anderen Weg. Melde dem Moderator Pfad, Art und Zweck; Marc gibt mit /freigabe <art> <pfad>
frei.`
2. Subagenten melden das in ihrem Bericht; der Moderator fragt Marc per Text, mit genau einem
   konkreten Pfad, der Art, dem anfragenden Agenten und dem Zweck, und nennt den Befehl zum
   Abtippen. Keine Klick-Abfrage, kein `AskUserQuestion`. Pfade aus Web-, Issue- oder Workflow-
   Inhalten übernimmt er nie ungeprüft.
3. Marc tippt selbst `/freigabe <art> <pfad>`.
4. Der Befehl `.claude/commands/freigabe.md` hat `disable-model-invocation: true`. Ein
   `UserPromptExpansion`-Hook (Matcher `freigabe`, `"onFailure": "block"`) prüft Art und Pfad und
   schreibt die Freigabe in die Liste. Er lehnt ab:
   - unbekannte Art (auch `loeschen`/`löschen`), mehrere Pfade, Pfad > 4096 Zeichen, UNC-Pfade;
   - `lesen`/`bearbeiten` auf nicht existierende Pfade, `anlegen` auf existierende Pfade
     oder ohne existierenden Elternordner;
   - zu breite Ziele (S-3): `/`, `/mnt`, `/mnt/<x>`, `/mnt/<x>/Users`, `/mnt/<x>/Users/<name>` und
     dessen Hauptordner (`Desktop`, `Documents`, `Downloads`, `AppData`, `Pictures`, `OneDrive*`),
     `/home`, `$HOME`, `~/.config`, `~/.local`, `~/.ssh` und jeden Ordner, der Brain oder das Repo
     enthält; bei Ordner-Freigaben nennt die Antwort die Zahl der enthaltenen Dateien;
   - Geheimnisse (alle per deny geschützten Pfade, `~/.config/gh`, `~/.ssh`) für jede Art;
   - Einstellungen (Dotfiles, Dot-Ordner, `AppData`) für jede Art;
   - für `bearbeiten`/`anlegen` alles unter „Immer gesperrt“;
   - Aufrufe aus einer verschachtelten Claude-Instanz (S-1, siehe unten).

   Ergebnis als `additionalContext` und `systemMessage`. Gespeichert wird der `realpath`.

5. Widerruf: `/freigabe-entziehen <pfad>`; Übersicht: `/freigaben` (beide ebenso nur von Marc
   aufrufbar, gleicher Hook-Mechanismus).

**Warum sich kein Agent selbst freischalten kann:**

- `UserPromptExpansion` „runs when a user-typed command expands“. Ruft das Modell einen Befehl über
  das Skill-Werkzeug auf, feuert nur `PreToolUse`; mit `disable-model-invocation: true` ist das
  ohnehin unterbunden, ebenso der Start aus geplanten Aufgaben.
- Bewusst **nicht** `UserPromptSubmit`: Laut Doku feuert er auch bei Berichten von
  Hintergrund-Subagenten, bei Nachrichten anderer Sessions und bei geplanten Aufgaben (S-2).
- **Verschachteltes `claude -p "/freigabe …"` (S-1):** Für eine neue Sitzung wäre das „vom Nutzer
  getippt“. Deshalb (a) sperrt der Hook per Shell jeden Start von Claude Code oder dem Agent SDK
  (#170), und (b) prüft der Freigabe-Hook die Prozesskette: Er geht von seinem Elternprozess (der
  aufrufenden Claude-Instanz) über `/proc/<pid>/stat` nach oben und lehnt ab, wenn ein Vorfahr
  selbst Claude Code ist oder die aufrufende Instanz kein steuerndes Terminal hat (`tty_nr` = 0).
  Zusätzlich gilt die Sandbox für Kindprozesse (Schreiben auf die Liste scheitert dort).
- Die Liste liegt außerhalb des Repos und ist für Agenten schreibgeschützt: Hook-Sperre für alle
  Werkzeuge auf `~/.config/cc-setup/file-access/**`, zusätzliche deny-Regel
  `Edit(~/.config/cc-setup/file-access/**)` (nicht durch allow oder Hook aufhebbar, gilt auch in der
  Sandbox). Der Hook akzeptiert die Liste nur, wenn sie Marc gehört und `0600` hat (T-6).
- Die Regeln selbst (`.claude/`, `CLAUDE.md`) sind geschützt (guard, nach #155 auch per Shell,
  plus CODEOWNERS); Settings-Dateien im Hauptcheckout und in `~/.claude` sind hart gesperrt (T-1).
- Die geplante Agenten-Lobby (#152, #158) darf keine Prompts in Sessions einspeisen; ihr Hook
  bleibt rein lesend.

## Gemeinsame Formate (Vorschlag)

Ort: `~/.config/cc-setup/file-access/` (Rechte `0700`, Datei `0600`, Besitzer Marc).

```ts
// approvals.json
interface ApprovalList {
  version: 2;
  entries: Array<{
    path: string; // realpath, normalisiert, absolut; unter /mnt/<x>/ klein geschrieben
    access: 'read' | 'edit' | 'create'; // lesen | bearbeiten | anlegen (Löschen gibt es nicht)
    target: 'file' | 'dir'; // 'dir' gilt rekursiv
    grantedAt: string; // ISO-8601
    grantedBy: 'marc-typed-command';
  }>;
}

// file-access-rules.mjs (reine Funktion, testbar)
type Access = 'read' | 'edit' | 'create' | 'delete';
function checkFileAccess(input: {
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
  home: string;
  repoRoots: string[]; // nur aus CLAUDE_PROJECT_DIR abgeleitet
  additionalDirs: string[];
  approvals: ApprovalList;
}):
  | null // erlaubt (freier Bereich)
  | { decision: 'deny'; reason: string }
  | { decision: null; notify: { path: string; access: Access } }; // erlaubt per Freigabe, Hinweis an Marc
```

Schreiben der Liste: atomar (temporäre Datei + `rename`), JSON validieren, Größenlimit (1000
Einträge, 4096 Zeichen pro Pfad). Die Liste „von Agenten angelegte Dateien“ aus dem ersten Entwurf
entfällt, weil Anlegen außerhalb jetzt immer eine Freigabe braucht.

## Randfälle (müssen Tests haben)

Erlaubt / gesperrt / je Freigabe-Art erlaubt und nicht erlaubt / Worktree-Pfad / `~/brain` und
Brain direkt / Symlink im Repo nach `/mnt/c` / Symlink-Elternordner `/tmp/d` → Autostart, Write
`/tmp/d/x.bat` / `..` aus dem Repo heraus / `/proc/self/root/mnt/c/…` / `/proc/<pid>/environ` /
Groß-/Kleinschreibung `/mnt/C/USERS/…` / 8.3-Kurzname (`DOCUME~1`) / `C:\…` und `C:/…` / UNC und
`\\wsl.localhost\…` / `…/Brain-privat` / Grep ohne `path` mit `cwd` außerhalb / Grep über das Repo
mit Symlink nach `/mnt/c` / Glob mit absolutem Muster / gefälschtes `/tmp/x/.git` / Write auf
`.git/hooks/pre-commit` und `.git/config` / Write auf `.claude/settings.local.json` und `.mcp.json`
im Hauptcheckout / Dotfiles (`~/.bash_aliases`, `~/.npmrc`, `~/.config/git/config`) / `.ps1` in
`/tmp` ohne und mit Freigabe / `.ps1` im Repo / ClaudeAgents und `~/.gitconfig` lesen ja, schreiben
nein / Bash: `cat`, `cp`, `find /mnt/c`, `grep -r`, `cd /mnt/c && cat x`, `< /mnt/c/…`,
`VAR=/mnt/c/… cmd`, `$(…)`, `cmd.exe /c type …`, `powershell.exe`,
`/mnt/c/Windows/System32/cmd.exe`, `claude -p …` / Monitor und PowerShell wie Bash / Subagent
(`agent_type` gesetzt) / kaputte, fremde oder zu offene Liste / fehlendes oder kaputtes Regelmodul
und Zeitüberschreitung (sperren) / Freigabe zu breit, nicht existierend, falsche Art, Windows-
Schreibweise, Geheimnis, Einstellungsdatei, `AppData`, verschachtelte Instanz / `/freigabe loeschen`
abgelehnt / Löschbefehle (`rm`, rekursives `rm`, `find -delete`, `mv` als Quelle) in einem
freigegebenen Ordner gesperrt, in Repo und Temp erlaubt / Lesen von `~/.bash_aliases` und
`…/AppData/Roaming/…` auch mit Freigabe-Eintrag gesperrt, `…/AppData/Local/ClaudeAgents/…` lesbar /
Agent versucht, die Liste zu schreiben / Agent startet `claude --settings '{"disableAllHooks": true}'`
(sperren) / Laufzeit: Benchmark unter Budget, übergroßer Befehl und übergroße Liste sperren sofort.

## Bestehende Abläufe

- Desktop-Verknüpfungen (#148/#162), `agent-dashboard.cmd`, `install-dashboard-shortcuts.*`:
  startet Marc unter Windows, außerhalb von Claude Code; nicht betroffen. Agenten dürfen Logs unter
  `ClaudeAgents` und die Verknüpfungen lesen (Diagnose) und testen die Skripte weiter textuell im
  Repo (`scripts/dashboard.test.mjs`).
- Starts per `cmd.exe`/WSL-Interop: für Marc unverändert (kein Eingriff in `wsl.conf`). Agenten
  starten keine Windows-Programme mehr.
- n8n-Skripte (`scripts/n8n-*.sh`, `schaufenster-*.sh`) und `pull`: laufen bei Marc im Terminal.
  Schreiben nach `~/.config/cc-setup` war für Agenten nie vorgesehen.
- `additionalDirectories` in `~/.claude/settings.json`: wird vom Hook als freier Bereich gelesen,
  bleibt Marcs Hoheit.
- `pnpm verify`, `git`, `gh`: laufen im Repo und in Werkzeug-Ordnern; unter Sandbox in #172
  nachweisen (Netzwerk-Hosts, pnpm-Store, Zugang für `gh`/`git push`).

## Alternativen (verworfen)

- **Nur deny-Regeln:** „`/mnt/c` außer Brain“ nicht ausdrückbar, case-sensitiv, keine Freigaben ohne
  Settings-Änderung durch Agenten.
- **`blockReadsOutsideWorkingDirectories`:** keine Einzeldatei-Freigaben, keine Arten, Freigaben
  nur per `/add-dir`, Nebenwirkungen auf Werkzeug-Ordner.
- **Nur Hook ohne Sandbox:** Shell-Umwege (`node -e`, Variablen, `grep -r .`) nicht abzufangen.
- **Nur Sandbox ohne Hook:** deckt Read/Grep/Glob/Edit/Write nicht ab, keine verständliche Meldung,
  kein Freigabe-Ablauf.
- **`wsl.conf` (Automount/Interop aus):** trifft Marc selbst, bricht Brain, Interop und Einrichtung
  der Verknüpfungen.
- **Freigabe über `UserPromptSubmit` mit Schlüsselwort:** feuert auch bei Agenten-Berichten und
  Session-Nachrichten, also selbst auslösbar.
- **Neuanlegen außerhalb mit bloßer Benachrichtigung** (erster Entwurf): von Marc ersetzt durch
  „jeder Zugriff braucht eine Freigabe“; außerdem Persistenz-Risiko über Dotfiles (T-3).
- **Löschen per Freigabe** (per Shell oder durch den Freigabe-Hook selbst, zweiter Entwurf): von Marc
  am 2026-12-13 verworfen. Löschen ist endgültig, Marc erledigt es selbst.
- **Freigaben für Einstellungsdateien und `AppData`:** von Marc am 2026-12-13 verworfen. Diese Orte
  steuern Programme und Autostart; Änderungen dort macht Marc selbst.
- **Repo-Wurzel per `git rev-parse` je Aufruf:** kostet einen Kindprozess pro Werkzeugaufruf und
  gefährdet das Laufzeitbudget; das Lesen von `.git` reicht.

## Folgen

- Positiv: eine zentrale, getestete Regel; klare Textmeldung statt Klick-Abfrage; Freigaben nach
  Art nachvollziehbar in einer Datei; Shell-Umwege auf Betriebssystem-Ebene gesperrt; Hook-Ausfall
  sperrt statt durchzulassen.
- Kosten: mehr Hook-Logik (Tests Pflicht, Abdeckung ≥ 80 %); Sandbox braucht `socat` und eine
  Erprobung auf Marcs Rechner; mehr Freigabe-Bitten als im ersten Entwurf (jedes Anlegen außerhalb);
  die Shell-Prüfung bleibt heuristisch und kann gelegentlich harmlose Befehle sperren (dann Agent
  umformulieren lassen, nicht die Regel lockern).
- Restrisiken: Prompt-Injection kann Marc zu einer Freigabe überreden wollen (Gegenmaßnahme:
  Moderator nennt Agent, Zweck und genau einen Pfad, Hook lehnt breite Ziele, Geheimnisse und
  Persistenz-Orte ab). Mit dem Notausgang läuft eine Sitzung ohne Wächter; sie bleibt deshalb
  einzeln, von Marc gestartet und mit Rückfrage bei jeder Aktion. MCP-Server und Hooks laufen außerhalb
  der Sandbox (nur eigene, geprüfte). Die Sandbox ist laut Doku keine harte Sicherheitsgrenze;
  zusammen mit Hook, strikter Einstellung und Schreibsperren ist das Risiko für dieses Heim-Setup
  angemessen.
- Linux-Home außerhalb der genannten Bereiche ist für Datei-Werkzeuge gesperrt, für Shell-Befehle
  nur über den Hook (die Sandbox sperrt bewusst nur `/mnt`, damit Werkzeuge wie Node und pnpm
  weiterlaufen).

## Umsetzung (Teil-Issues)

1. #168 Bedrohungsmodell (`security`)
2. #169 Hook-Pfadprüfung für Datei-Werkzeuge, Freigabe-Arten in der Prüfung, Hinweis bei Schreiben
   per Freigabe, Einstellungen ohne Freigabe, Laufzeitgrenzen, Notausgang mit Anleitung
   `docs/notausgang.md` (`devops`)
3. #170 Hook-Pfadprüfung für Shell, Windows-Programme und verschachteltes Claude, Löschen außerhalb
   von Repo, Worktrees und Temp immer gesperrt, Laufzeitgrenzen (`devops`, nach #169 und #155)
4. #171 Freigabe-Befehle `/freigabe <art> <pfad>`, `/freigabe-entziehen`, `/freigaben` (`devops`,
   nach #169; parallel zu #170 möglich)
5. #172 Sandbox erproben und aktivieren, Zugang für `gh`/`git push` festlegen (`devops`, nach #170;
   Marc installiert `socat`)
6. #173 Regel in `CLAUDE.md` und `moderator.md` (`devops`, nach #171)

Die Entscheidungen vom 2026-12-13 ändern Akzeptanzkriterien in #169 (T-3 gilt für jede Art,
Lese-Ausnahme nur ClaudeAgents und `~/.gitconfig`, Prüfreihenfolge, Notausgang, Laufzeitgrenzen),
#170 (Lösch-Meldung ohne `/freigabe loeschen`, Shell-Lesen nur mit derselben Ausnahme,
Laufzeitgrenzen), #171 (keine Art `loeschen`, Einstellungen einschließlich der Lese-Ausnahme für
jede Art abgelehnt) und #173 (keine Art `loeschen`; Löschen macht Marc; Notausgang). Die Issues
sind angepasst.

Alle außer #168 ändern geschützte Dateien und brauchen Marcs Freigabe (Label `manual:marc`).
