# 0008 – Dateizugriff der Agenten außerhalb von Repo und Vault

- Status: Angenommen; Umsetzung (#169–#173) ruht nach Entscheidung von Marc (13.12.2026), bis es
  konkreten Anlass gibt. (Vorgeschlagen 2026-12-12, überarbeitet 2026-12-13 nach Security-Review
  S12 bis S22.)
- Datum: 2026-12-13
- Issue: #165 (Zusammenspiel mit #155 Shell-Schreibzugriffe, #153/#154 Auto-Modus, #158 Lobby-Hook)
- Bedrohungsmodell: `docs/threat-models/agent-file-access.md` (#168); IDs wie `T-2` verweisen darauf
- Geprüft gegen: Claude Code 2.1.346 (installiert), Doku code.claude.com (Hooks, Sandbox-Übersicht,
  -Einrichtung und -Referenz, Settings-Referenz zu `sandbox.credentials` und
  `sandbox.network.tlsTerminate`, Stand 2026-12-13), Microsoft-Doku zu `wsl.conf`, git 2.53.0,
  gh 2.46.0, Claude-Code-Issue anthropics/claude-code#95752 (git über HTTPS mit maskiertem Token)

## Kurzfassung (für Marc)

- **Zwei Schichten:** (1) Der vorhandene Wächter-Hook prüft künftig bei _jedem_ Dateizugriff
  (Lesen, Suchen, Bearbeiten, Anlegen, Shell-Befehl), ob der Pfad in einem freien Bereich liegt.
  Wenn nicht, bekommt der Agent die Meldung „braucht Marcs ausdrückliche Freigabe per Text“, es
  erscheint keine Klick-Abfrage. (2) Die eingebaute Sandbox von Claude Code sperrt Shell-Befehlen
  zusätzlich auf Betriebssystem-Ebene das Lesen von `C:` (`/mnt` und weitere Windows-Laufwerks-
  Einhängungen), ausgenommen dein Brain-Ordner, und das Lesen von Linux-Einstellungen mit
  Zugangsdaten (`~/.ssh`, `~/.config`, Shell-Verlauf, Claude-Anmeldung). Damit greifen auch Umwege
  wie kleine Node- oder Python-Skripte nicht. **Bis die Sandbox aktiviert ist** (#172, erst nach
  dem Bot-Token #27/#28 und den Nachweisen unter „Aktivierungsbedingungen“), **gilt nur die
  Hook-Schicht**; Umwege per Skript sind bis dahin nicht technisch gesperrt.
- **Frei bleiben:** Repo mit Worktrees, Brain (auch über `~/brain`), Temp/Scratchpad, Werkzeug-
  Ordner (Node, pnpm, Caches), im Claude-Ordner `~/.claude` nur die Daten dieses Projekts und die
  Pläne, und die Orte, die das Setup schon heute nutzt (Tabelle unten). Einige davon nur zum Lesen.
- **Alles andere braucht deine Freigabe per Text**, egal ob Lesen, Bearbeiten oder Anlegen. Auch
  ausführbare Dateien und Skripte (`.exe`, `.ps1`, `.py`, `.mjs` …) in Temp und Brain brauchen
  eine Freigabe. Eine bloße Benachrichtigung gibt es nicht mehr.
- **Löschen außerhalb der freien Bereiche machst du selbst.** Agenten dürfen dort nichts löschen,
  auch nicht mit Freigabe. Sie nennen dir, was weg kann, und du löschst es im Explorer oder Terminal.
- **Freigabe:** Der Moderator fragt dich per Text („Agent X möchte `…` anlegen, um …“). Du antwortest
  mit dem getippten Befehl `/freigabe <art> <pfad>`, also `lesen`, `bearbeiten` oder `anlegen`. Die
  Art erlaubt genau die Zugriffe, die dafür nötig sind (wer anlegen darf, darf die neue Datei danach
  auch lesen und bearbeiten). Nur dieser von dir getippte Befehl wirkt. Agenten können ihn nicht
  auslösen, und die Freigabe-Liste ist für Agenten schreibgeschützt. Zurücknehmen mit
  `/freigabe-entziehen <pfad>`, Überblick mit `/freigaben`.
- **Freigaben gelten nur für die Datei-Werkzeuge** (Lesen, Suchen, Bearbeiten, Anlegen), nicht für
  Shell-Befehle (deine Entscheidung vom 2026-12-13, „einfache Variante“). Der Freigabe-Befehl
  ändert deine Claude-Einstellungen (`~/.claude/settings.json`) nie. Folge, bewusst in Kauf
  genommen: Ein Compiler oder Skript kann nicht direkt in einen freigegebenen Ordner schreiben.
  Programme bauen Agenten im Repo; an den Zielort kopierst du sie selbst.
- **Immer gesperrt** (auch mit Freigabe): Einstellungsdateien (Dotfiles wie `~/.bashrc`, Ordner wie
  `~/.config`) und der Windows-Ordner `AppData`, Autostart- und Programm-Ordner, die Regeln selbst
  (Settings, Hooks, Freigabe-Liste), Claudes Erinnerungen (`memory/`), Claude-Anmeldung und
  -Verlauf, Windows-Kurznamen wie `PROGRA~1` und `.git`-Interna. Einzige Ausnahme: Agenten dürfen
  `%LOCALAPPDATA%\ClaudeAgents\` (Logs des Dashboards) und `~/.gitconfig` **lesen**, und zwar nur
  mit den Datei-Werkzeugen. Ändern, Anlegen und Löschen bleibt dort gesperrt, auch mit Freigabe.
  Alles andere in `AppData` und in Einstellungsdateien bleibt für jede Zugriffsart gesperrt.
- **Notausgang:** Sperrt der Wächter wegen eines Fehlers alles, startest du selbst eine einzelne
  Sitzung ohne Hooks (Stufe 1) oder, falls die Sandbox das Problem ist, ohne Hooks und Sandbox
  (Stufe 2) und lässt ihn darin reparieren (Anleitung `docs/notausgang.md`, Befehle unter
  „Notausgang“). Agenten können diesen Weg nicht nutzen.
- **Schnell:** Der Wächter prüft jeden Werkzeugaufruf ohne Netzwerk, ohne KI und ohne Ordner zu
  durchsuchen, im Mittel unter 50 ms. Alle Zahlen stehen an einer Stelle: „Grenzwerte“.
- **Ausführbare Dateien im Repo** bleiben erlaubt (Review und CI prüfen sie). Der Moderator nennt
  dir neue oder geänderte ausführbare Dateien ausdrücklich in seinem Bericht.
- **Agenten starten keine Windows-Programme.** Desktop-Verknüpfungen, Starts per `cmd.exe`/WSL und
  die n8n-Skripte startest du selbst, außerhalb von Claude Code. Die Regeln gelten nur für Agenten.
- **GitHub-Befehle laufen in der Sandbox** (Überarbeitung 2026-12-13, ersetzt die Ausnahme
  `excludedCommands`): `gh` läuft wie jeder andere Shell-Befehl in der Sandbox, Netzwerk nur zu
  GitHub. Das Token sieht kein Shell-Befehl: In der Sandbox steht in der Token-Datei nur ein
  Platzhalter, und erst der Netzwerk-Proxy von Claude Code setzt das echte Token ein, und zwar nur
  bei Anfragen an `api.github.com`. Ehrliches Restrisiko: Jeder Shell-Befehl kann das Token über den
  Proxy _benutzen_. Was er damit darf, bestimmen allein die Rechte des Tokens. Deshalb vorher der
  Wechsel auf das eingeschränkte Bot-Token aus ADR 0003 (#27/#28). Eingeschaltet wird das nur, wenn
  #172 auf deinem Rechner belegt, dass der Proxy das Token nirgends sonst einsetzt als in der
  Anmeldung (sonst könnte ein Befehl es sich als Text zurückschicken lassen) und dass das Bot-Token
  weder ohne deine Freigabe mergen noch direkt auf `main` schreiben kann. Fehlt ein Nachweis, bleibt
  `gh` wie heute und du entscheidest neu.
- **git push/fetch:** sollen ebenfalls in die Sandbox. Nach einem offenen Fehlerbericht klappt das
  Einsetzen des Tokens bei git aber noch nicht (git verpackt das Token anders als `gh`). #172 prüft
  das auf deinem Rechner. Klappt es nicht, laufen nur `git push origin …` und `git fetch origin …`
  als enge Ausnahme außerhalb der Sandbox, mit festen Prüfungen (unter „Rückfall“). Dieser
  Rückfall wird **nur dann überhaupt gebaut**, wenn #172 zeigt, dass git in der Sandbox nicht
  funktioniert. Und selbst dann wird er erst eingeschaltet, nachdem er eine **eigene
  Security-Prüfung** bestanden hat (eigenes Review des fertigen Hooks plus Nachweise auf deinem
  Rechner); fällt sie durch, bleiben git-Befehle wie heute und du entscheidest neu. `git pull`
  nutzen Agenten nicht mehr (stattdessen `git fetch` und danach `git merge`/`git rebase` in der
  Sandbox).
- **Für dich zu tun (einmalig):** `sudo apt-get install socat` in WSL (für die Sandbox), das
  Bot-Token nach ADR 0003 einrichten (#27), die Sandbox-Einträge für GitHub in deine
  `~/.claude/settings.json` übernehmen (Vorlage unter „Sandbox-Einstellungen“; nur dort wirken sie)
  und die geschützten PRs freigeben.

## Kontext

- Claude Code läuft in WSL2 (Ubuntu). DrvFs mountet ganz `C:` unter `/mnt/c`; der Vault liegt unter
  `/mnt/c/Users/schlu/Desktop/Brain`, also mitten im Desktop. `~/brain` ist ein Symlink darauf.
  Docker Desktop hängt zusätzlich einen Windows-Ordner per DrvFs unter `/Docker/host` ein
  (`/proc/self/mountinfo`: Typ `9p`, `aname=drvfs`); weitere solche Einhängungen sind möglich.
- Auf DrvFs lösen 8.3-Kurznamen auf (`/mnt/c/PROGRA~1` ist `Program Files`), `realpath` behält
  aber den Kurznamen bei. Namensbasierte Sperren lassen sich so umgehen.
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
  - **Einfache Variante für Freigaben** (Wortlaut in #165): „Der Freigabe-Hook ändert
    ~/.claude/settings.json nie automatisch. Freigegebene Pfade gelten nur für die Datei-Werkzeuge
    (Read/Edit/Write/Grep/Glob); per Shell bleiben sie gesperrt, Agenten erzeugen außerhalb von
    Repo/Worktrees keine Programmdateien.“ Das ersetzt den Entwurf, nach dem der Freigabe-Hook
    Pfade in `sandbox.filesystem.allowWrite`/`allowRead` einträgt; Befund T-9 des
    Bedrohungsmodells ist damit durch Entscheidung vermieden.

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
  Marcs `Read(~/.config/gh/**)` wird so auch zu `denyRead`; `allowRead` öffnet darin einzelne
  Dateien wieder (Folgen für `gh` unter „GitHub-Zugriff in der Sandbox“).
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
- Lesen ist standardmäßig fast überall erlaubt. Ab 2.1.341 verbirgt die Sandbox einige
  Zugangsdaten (`~/.ssh` außer öffentlichen Schlüsseln, Claudes Anmelde-Token u. a.), aber
  ausdrücklich nicht `~/.claude.json`, die GitHub-CLI, Git über HTTPS oder Windows-Profile.
- `Edit(path)`-allow-Regeln werden zu `allowWrite`, `Read(path)`-deny-Regeln zu `denyRead`.
  Änderungen an diesen Listen während einer Sitzung übernimmt Claude Code laut Settings-Referenz
  in die laufende Sitzung („applies the change to the running session“).
- Netzwerk läuft über einen Proxy; im Auto-Modus entscheidet der Klassifizierer über neue Hosts.
  `sandbox.network.strictAllowlist: true` (nur Benutzer-Settings) sperrt alle nicht gelisteten
  Hosts ohne Rückfrage. Doku-Warnung: „A command can send anything it reads to a host you allow“;
  der Proxy prüft nur Hostnamen (Domain-Fronting möglich).
- **Zugangsdaten maskieren** (`sandbox.credentials`, nur aus Benutzer-Settings, `--settings` oder
  verwalteten Settings): Mit `"mode": "mask"` lesen Sandbox-Befehle unter Linux/WSL2 eine Kopie der
  Datei, in der das Geheimnis durch einen Platzhalter ersetzt ist; „The sandbox proxy substitutes
  the real value on outbound requests“, und zwar nur zu den Hosts in `injectHosts`. Voraussetzung
  ist `sandbox.network.tlsTerminate` (laut Doku „experimental“; der Proxy bricht TLS mit einer
  eigenen Sitzungs-CA auf). Die Doku zeigt genau diesen Fall für `~/.config/gh/hosts.yml` mit
  `injectHosts: ["api.github.com"]`. Ohne passendes `extract` fällt der Eintrag auf `deny` zurück
  (`onExtractNoMatch: "deny"`). Öffnet zusätzlich ein `allowRead` diesen Pfad, macht das laut Doku
  aus `deny` einen Fehler und gibt bei fehlender Maske die echte Datei frei; die Token-Datei steht
  deshalb nie in `allowRead` (S14).
- **Offen: wo der Proxy ersetzt** (S12): Die Doku sagt nur „substitutes the real value on outbound
  requests“ und nennt keine Beschränkung auf den `Authorization`-Header; anthropics/claude-code#95752
  zitiert sie mit „headers and request bodies“. Ersetzt der Proxy den Platzhalter auch im Body, in
  der Query oder in beliebigen Headern, kann jeder Sandbox-Befehl das echte Token lesen (zum Beispiel
  `POST api.github.com/markdown` mit dem Platzhalter als Text gibt es gerendert zurück) oder als
  Issue-Kommentar veröffentlichen. Dann wäre die Maskierung wertlos. #172 prüft das als harte
  Schranke (unter „Aktivierungsbedingungen“).
- **Grenze bei git:** git über HTTPS schickt das Token als HTTP-Basic-Anmeldung (Base64). Laut
  anthropics/claude-code#95752 (bestätigt mit 2.1.303 unter WSL2, am 2026-12-08 ohne Fix wegen
  Inaktivität geschlossen) ersetzt der Proxy den Platzhalter darin nicht; `gh api` klappt,
  `git ls-remote`/`fetch`/`push` scheitern mit „Authentication failed“. Ob 2.1.346 das kann, ist
  nicht dokumentiert; #172 prüft es.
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
auf `…/Brain`). UNC-Pfade (`\\server\…`, `\\wsl$\…`, `\\wsl.localhost\…`, `\\?\…`) sind immer
gesperrt.

**Windows-Bereiche** sind `/mnt/<laufwerk>/` und jede weitere DrvFs-Einhängung. Der Hook liest dazu
je Aufruf einmal `/proc/self/mountinfo` (eine bekannte Datei, kein Scan) und nimmt jeden
Einhängepunkt vom Typ `drvfs` oder `9p` mit `aname=drvfs` dazu (heute `/Docker/host`). In
Windows-Bereichen gilt:

- Vergleich case-insensitiv.
- **8.3-Kurznamen sind hart gesperrt:** Passt ein Pfadteil unterhalb des Einhängepunkts auf
  `/~\d/` (zum Beispiel `PROGRA~1`, `STARTM~1`, `CLAUDE~1.LNK`), ist der Pfad für jede Art
  gesperrt, ohne Freigabe (Stufe 1). Der Freigabe-Hook lehnt solche Pfade ebenfalls ab. Agenten
  verwenden die langen Namen.
- Alles, was nicht ausdrücklich frei ist, fällt unter „Rest“ (Freigabe nötig), auch unter
  `/Docker/host`.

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
Datei), **löschen** (nur per Shell, Befehlsliste unter „Werkzeuge im Hook“). Löschen ist für
Agenten nur in Repo, Worktrees und Temp erlaubt. Außerhalb davon gibt es dafür **keine
Freigabe-Art**: Marc löscht selbst (Entscheidung 2026-12-13). Der Agent nennt ihm dazu den Pfad und
den Grund in seinem Bericht.

| Bereich                      | Pfade                                                                                                                                                  | Lesen                            | Bearbeiten / Anlegen                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Repo                         | Hauptcheckout und `<hauptcheckout>/.claude/worktrees/*` (siehe oben)                                                                                   | frei                             | frei, auch ausführbare Dateien (bestehende Regeln für geschützte Dateien; Ausnahmen unter „Immer gesperrt“)         |
| Vault                        | `permissions.additionalDirectories` aus `~/.claude/settings.json` (heute nur Brain, nur lesend ausgewertet) und der Symlink `~/brain`                  | frei (außer Dot-Pfaden, Stufe 4) | frei (außer Dot-Pfaden); ausführbare Dateien nur mit Freigabe (Stufe 5)                                             |
| Temp                         | `/tmp`, `$TMPDIR`, Scratchpad `/tmp/claude-<uid>/…`                                                                                                    | frei                             | frei; ausführbare Dateien nur mit Freigabe (Stufe 5)                                                                |
| Werkzeuge                    | `~/.nvm`, `~/.cache`, `~/.npm`, `~/.local/share/pnpm`, `~/.local/state/pnpm`                                                                           | frei                             | gesperrt (Datei-Werkzeuge); Programme wie pnpm schreiben per Shell im Rahmen der Sandbox                            |
| Claude                       | `~/.claude/projects/<eigenes Projekt>/**` (ohne `memory/` beim Schreiben) und `~/.claude/plans/**`                                                     | frei                             | nur `~/.claude/plans/**`                                                                                            |
| Lese-Ausnahme (Marc)         | `<Windows-Profil>/AppData/Local/ClaudeAgents/**` (Logs, `start.cmd`, Icon) und `~/.gitconfig`, sonst nichts in `AppData` oder Einstellungen            | frei, nur Datei-Werkzeuge        | gesperrt, auch mit Freigabe (`start.cmd` läuft bei jedem Dashboard-Start, `.gitconfig` steuert git)                 |
| Schon genutzt, nur lesen     | `<Windows-Profil>/Desktop/Claude Agents*.lnk`                                                                                                          | frei, nur Datei-Werkzeuge        | gesperrt, auch mit Freigabe                                                                                         |
| Schon genutzt, nur Programme | `~/.config/gh/` (`gh`, git-Credential-Helper), `~/.config/cc-setup/n8n.env`, `~/.local/share/cc-setup/n8n-raw/` (`pull`)                               | gesperrt (Geheimnis)             | gesperrt; `gh` liest `hosts.yml` in der Sandbox nur maskiert (Token ersetzt), siehe „GitHub-Zugriff in der Sandbox“ |
| System                       | alles außerhalb von `$HOME`, `/home`, `/root`, `/media`, `/run/media`, `/srv` und den Windows-Bereichen, ohne `/proc/<pid>/{environ,mem,fd,map_files}` | frei                             | gesperrt                                                                                                            |
| Einstellungen                | Dot-Pfade unter `$HOME` und `<Windows-Profil>/`, alles unter `<Windows-Profil>/AppData/` (Details unten)                                               | gesperrt, ohne Freigabe          | gesperrt, ohne Freigabe                                                                                             |
| Freigegeben                  | Einträge in `approvals.json`                                                                                                                           | je nach Art                      | je nach Art (siehe „Freigabe-Arten“)                                                                                |
| Rest                         | alles andere unter `$HOME`, `/home`, `/root`, `/media`, `/run/media`, `/srv` und in den Windows-Bereichen                                              | gesperrt (Freigabe)              | gesperrt (Freigabe)                                                                                                 |

`<Windows-Profil>` steht für `<Windows-Bereich>/Users/<name>` (heute `/mnt/c/Users/*`). Im Code
steht der Windows-Benutzername nicht (`*`), damit keine persönlichen Pfade ins Repo kommen; die
Lese-Einträge sind nur lesbar und damit harmlos für andere Benutzerordner. `<eigenes Projekt>`
ist der Ordnername, den Claude Code aus dem Hauptcheckout bildet (jedes Zeichen außer Buchstaben
und Ziffern wird `-`, für `/home/<user>/CC-Setup` also `-home-<user>-CC-Setup`), genau dieser Name oder dieser Name gefolgt von
`--claude-worktrees-`. Ein Präfixvergleich ohne diese Grenze ist falsch (`…-CC-Setup2`).

**Prüfreihenfolge** (verbindlich für #169–#171 und das Bedrohungsmodell; die erste passende
Stufe entscheidet, „gesperrt“ heißt Meldung ohne Klick-Abfrage):

1. **Hart gesperrt, jede Art, keine Freigabe:**
   - Formfehler: Pfad länger als die Grenze, UNC-Pfad, nicht normalisierbar.
   - 8.3-Kurznamen in Windows-Bereichen (siehe „Pfade normalisieren“).
   - Geheimnisse: alle Pfade der Geheimnis-deny-Regeln (`**/.env`, `**/.env.*`, `**/*.pem`,
     `**/*.key`, `~/.ssh/**`, `~/.aws/**`, `~/.config/gh/**`, `~/.config/cc-setup/n8n.env`,
     `~/.local/share/cc-setup/n8n-raw/**`), dazu `~/.claude/.credentials.json`,
     `~/.claude/history.jsonl`, `~/.claude.json`, `~/.git-credentials`, `~/.bash_history`.
     Diese Liste prüft der Hook selbst, weil `Read`-deny bei Grep/Glob nur „best effort“ wirkt.
2. **Immer gesperrt für bearbeiten, anlegen und löschen** (auch mit Freigabe; lesen geht weiter
   zu Stufe 3): Liste unter „Immer gesperrt“.
3. **Lese-Ausnahme:** lesen von `AppData/Local/ClaudeAgents/**` und `~/.gitconfig` ist frei (nur
   Datei-Werkzeuge). Das sind die einzigen Ausnahmen innerhalb von `AppData` und Einstellungen.
4. **Einstellungen, jede Art, keine Freigabe:** jeder Pfad unter `$HOME` oder `<Windows-Profil>/`,
   bei dem ein Pfadteil unterhalb dieser Wurzel mit `.` beginnt, und alles unter
   `<Windows-Profil>/AppData/`. **Ausgenommen** (gehen weiter zu Stufe 5) sind nur: Repo und
   Worktrees (dort gelten Stufe 2 und die Regeln für geschützte Dateien, zum Beispiel für
   `.claude/` und `.github/`), Temp, die Werkzeug-Ordner der Tabelle und die Claude-Zeile
   (`~/.claude/projects/<eigenes Projekt>/**`, `~/.claude/plans/**`). Der Vault ist **nicht**
   ausgenommen: `.obsidian/` bleibt gesperrt. Alles andere unter `~/.claude` (fremde
   Projekt-Transkripte, `settings*.json`, `skills`, `file-history`, `sessions` …) ist damit
   ebenfalls gesperrt. Freigabe-Einträge zählen hier nicht.
5. **Ausführbare Dateien außerhalb von Repo und Worktrees:** bearbeiten oder anlegen einer Datei
   mit einer Endung aus der Liste unten ist nur per Freigabe erlaubt, auch in Temp und Vault. Die
   freien Zeilen (Stufe 6) zählen dafür nicht; es geht direkt weiter zu Stufe 7. Lesen ist davon
   nicht betroffen.
6. **Freie Zeilen** (Repo, Vault, Temp, Werkzeuge, Claude, Verknüpfungen, System) im dort
   genannten Umfang. Löschen nur in Repo, Worktrees und Temp.
7. **Freigaben** aus `approvals.json` (nie für löschen).
8. **Rest:** gesperrt, Meldung „braucht Marcs Freigabe“.

**Ausführbare Dateien** (einzige Endungsliste, Vergleich case-insensitiv): `.exe`, `.com`, `.bat`,
`.cmd`, `.ps1`, `.psm1`, `.psd1`, `.vbs`, `.vbe`, `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`,
`.jse`, `.wsf`, `.wsh`, `.hta`, `.lnk`, `.url`, `.scr`, `.cpl`, `.pif`, `.msi`, `.msp`, `.reg`,
`.jar`, `.sh`, `.bash`, `.py`, `.pyw`, `.desktop`. Die Antwort auf eine solche Freigabe enthält
den Zusatz „ausführbare Datei“. Per Shell zusätzlich gesperrt: `chmod` mit Ausführungsrecht
(`+x`, `u+x`, Oktalmodus mit x-Bit) außerhalb von Repo und Worktrees.

**Immer gesperrt** zum Bearbeiten, Anlegen und Löschen, auch mit Freigabe (Stufe 2; Schutz vor
dauerhaft eingeschleustem Code und vor dem Abschalten der Regeln):

- Windows-Autostart (`<Windows-Profil>/AppData/Roaming/Microsoft/Windows/Start Menu/**`,
  `<Windows-Bereich>/ProgramData/Microsoft/Windows/Start Menu/**`) und Programm-Ordner
  (`<Windows-Bereich>/Program Files*/**`, `<Windows-Bereich>/ProgramData/**`,
  `<Windows-Bereich>/Windows/**`); Kurznamen dafür fängt Stufe 1 ab.
- `~/.config/autostart/**`, `~/.config/systemd/**`, `~/.local/bin/**`, `~/bin/**`,
  Shell-Startdateien (`~/.bashrc`, `~/.profile`, `~/.bash_profile`, `~/.zshrc`).
- Alle Einstellungen (Stufe 4). Einzige schreibbare Stelle unter `~/.claude` ist
  `~/.claude/plans/**`.
- `~/.claude/settings*.json`, `~/.claude/{commands,agents,skills,hooks}/**`,
  `~/.claude/projects/*/memory/**` (wird in jede künftige Sitzung geladen; Marc pflegt es selbst),
  `~/.config/cc-setup/file-access/**`.
- `**/.claude/settings.local.json` überall (Hauptcheckout, Worktrees, jeder andere Ort): hartes
  `deny`, zusätzlich per Permission-deny `Edit(//**/.claude/settings.local.json)`. Die Datei ist
  per `.gitignore` von Reviews ausgenommen und würde in jeder späteren Sitzung in diesem Ordner
  wirken (etwa `disableAllHooks`).
- `.claude/settings.json` und `.mcp.json` im Hauptcheckout: hartes `deny`, keine Klick-Abfrage
  (T-1). In Worktrees bleibt es beim bestehenden PR-Ablauf (versionierte Dateien, Review sieht sie).
- `**/.git/**` und `.git`-Dateien in Repo und Worktrees für Datei-Werkzeuge (T-4); git selbst
  schreibt dort weiter.
- Die schon genutzten Orte aus der Tabelle (ClaudeAgents, Verknüpfungen, `~/.gitconfig`).

Der Freigabe-Hook lehnt `/freigabe` für alle Pfade der Stufen 1 und 4 (auch ClaudeAgents und
`~/.gitconfig`) für jede Art ab, mit dem Hinweis, dass Marc Einstellungen selbst ändert, und für
Stufe 2 die Arten `bearbeiten` und `anlegen`.

### Werkzeuge im Hook

- **Matcher** PreToolUse: `Read|Grep|Glob|Edit|Write|MultiEdit|NotebookEdit|Bash|Monitor|PowerShell`,
  PostToolUse: `Write|Edit|MultiEdit|NotebookEdit`. Beide Matcher bestehen nur aus Namen und `|`
  und werden laut Doku als Liste exakter Namen ausgewertet, nicht als regulärer Ausdruck. Alle
  guard-Hooks mit `"onFailure": "block"` und dem Zeitlimit aus „Grenzwerte“.
- **Read:** `file_path`. **Grep:** `path` (Standard `cwd`) und ein absolutes `glob`. **Glob:**
  `path` und `pattern`, falls absolut. Liegt `path` über einem gesperrten Bereich (zum Beispiel
  Grep über `~/.claude` oder `$HOME`), wird gesperrt, statt Treffer nachträglich zu filtern.
- **Edit, MultiEdit, NotebookEdit:** „bearbeiten“. **Write:** existiert die Datei, „bearbeiten“,
  sonst „anlegen“.
- **Bash, Monitor, PowerShell (best effort, Auffangnetz ist die Sandbox):** Pfad-Tokens erkennen
  (absolut, `~`, `./`, `../`, `C:\`, `C:/`, UNC, Umleitungsziele `>`/`>>`/`<`, `VAR=/pfad`,
  `--opt=/pfad`), `cd` innerhalb des Befehls nachverfolgen, jedes Token prüfen; `$(…)`, Backticks,
  `eval` und Base64-Dekodierung in Pfaden im Zweifel sperren.
  - **Freigaben gelten per Shell nicht** (Entscheidung 2026-12-13): Lesen und Schreiben per Shell
    ist nur in den freien Zeilen im dort genannten Umfang erlaubt, ohne die Lese-Ausnahme und die
    Verknüpfungen (die Sandbox sperrt `/mnt` und `~/.config` ohnehin). Einträge in
    `approvals.json` wertet die Shell-Prüfung nicht aus. Die Meldung verweist auf das passende
    Datei-Werkzeug (Read, Edit, Write).
  - **Programmdateien per Shell** (Compiler, Build, Kopieren, Umleiten einer Datei mit Endung aus
    der Liste „Ausführbare Dateien“) entstehen nur in Repo und Worktrees. Außerhalb davon ist das
    gesperrt, auch in Temp; Marc kopiert fertige Programme selbst an ihren Zielort.
  - **Löschbefehle** (gesperrt außerhalb von Repo, Worktrees und Temp, auch in freigegebenen
    Pfaden): `rm`, `rmdir`, `unlink`, `shred`, `mv` (Quelle; Ziel zählt als anlegen),
    `find … -delete`, `find … -exec rm|unlink|shred …`, `xargs rm|unlink|shred`,
    `rsync --delete*`/`--remove-source-files`, `git clean`, `git rm` außerhalb des Repos,
    `truncate`, `dd of=…`, `cp /dev/null …`, Leeren per Umleitung (`> datei`, `: > datei`,
    `>| datei` auf eine bestehende Datei; `>>` zählt als bearbeiten), unter PowerShell/cmd
    `Remove-Item`, `ri`, `rm`, `del`, `erase`, `rd`, `rmdir`, `Clear-Content`, `Clear-Item`,
    `Move-Item`/`mi`/`move` (Quelle), `Set-Content`/`Out-File` ohne `-Append` auf bestehende Dateien.
    Ein Programm, das selbst löscht (`node -e`, Python), ist außerhalb von Repo, Worktrees und
    Temp durch die Sandbox begrenzt (Schreiben nur dort, Lesesperre für `/mnt`).
- **Windows-Programme** sind für Agenten gesperrt, mit eigener Meldung: `*.exe`, `cmd`,
  `powershell`, `pwsh`, `wsl`, `explorer`, `wslview`, `wslpath`-Umwege, `rundll32`, `reg`,
  `schtasks`, `/init`, auch mit vollem Pfad und in Verkettungen. Sie lesen Windows-Pfade direkt und
  umgehen alle Linux-Regeln. Umbenannte Kopien fängt nur die Sandbox ab (I-2).
- **Claude Code selbst** ist per Shell gesperrt: `claude`, voller Pfad, `node …/claude-code/…`,
  `node …/claude-agent-sdk/…` (S-1, E-1). Die Namensliste ist umgehbar (Kopie nach `/tmp`,
  `exec -a`); die eigentliche Grenze ist, dass eine verschachtelte Instanz auch ohne Hooks weder
  `approvals.json` noch `~/.claude/settings*` schreiben kann. Das weist #172 nach.
- **`gh`** läuft in der Sandbox (siehe „GitHub-Zugriff in der Sandbox“) und wird wie jeder
  Shell-Befehl geprüft: Datei-Argumente (`--body-file`, `-F`/`--field @datei`) als Pfad-Tokens.
  Eine eigene `gh`-Positivliste gibt es nicht mehr. Zusätzlich gesperrt bleiben nur `gh browse`
  und die Optionen `-w`/`--web` (starten einen Windows-Browser, siehe „Windows-Programme“).
- **`git pull`** ist für Agenten gesperrt (Meldung: `git fetch origin` und danach `git merge` bzw.
  `git rebase` verwenden). **`git push`/`git fetch`** laufen in der Sandbox; nur wenn #172 zeigt,
  dass die Anmeldung dort scheitert, gilt der „Rückfall“ unter „GitHub-Zugriff in der Sandbox“.
- **Hinweis (R-1):** Schreibt ein Agent mit einer Freigabe außerhalb der freien Bereiche, gibt der
  PostToolUse-Hook `systemMessage` aus
  (`Hinweis für Marc: Agent <agent_type> hat <pfad> angelegt|bearbeitet (Freigabe <art>).`).
- Die Pfadlogik liegt in einem eigenen Modul (`.claude/hooks/file-access-rules.mjs`), damit sie
  unabhängig von #155 (`guard-rules.mjs`) getestet und gemerged werden kann. `guard.mjs` lädt beide
  Regelsätze per dynamischem `import()` **innerhalb** von `try` und sperrt bei jedem Fehler; die
  erste Sperre gewinnt. Unlesbare oder kaputte Listen: sperren mit Hinweis auf die Ursache, nicht
  überschreiben.
- **MCP-Werkzeuge** sind nicht im Matcher. MCP-Server laufen außerhalb der Sandbox; ein Werkzeug
  mit Pfad-Parametern würde die Regel umgehen (Restrisiko, siehe „Folgen“). Ein neuer MCP-Server
  mit Dateizugriff braucht deshalb eine eigene Entscheidung (ADR) vor der Einrichtung.

### Grenzwerte (einzige Quelle für alle Zahlen)

Diese Tabelle ist verbindlich für #169–#172 und das Bedrohungsmodell; andere Stellen verweisen
nur hierher. Überschreitungen sperren sofort mit eigener Meldung, ohne weitere Prüfung.

| Grenze                                                  | Wert                                                                | Wo                  |
| ------------------------------------------------------- | ------------------------------------------------------------------- | ------------------- |
| Hook-Eingabe (stdin, ganzes JSON) für PreToolUse        | höchstens 16 MiB, sonst sperren                                     | guard (#169)        |
| Hook-Eingabe für PostToolUse                            | höchstens 16 MiB, sonst nur `systemMessage` „Hinweis nicht prüfbar“ | guard (#169)        |
| Shell-Befehl (Bash, Monitor, PowerShell)                | höchstens 64 KiB                                                    | guard (#170)        |
| Pfad-Tokens je Shell-Befehl                             | höchstens 200                                                       | guard (#170)        |
| Pfadlänge (nach Normalisierung)                         | höchstens 4096 Zeichen                                              | guard, Freigabe     |
| `approvals.json`                                        | höchstens 1 MiB und 1000 Einträge, sonst „kaputt“ (sperren)         | guard, Freigabe     |
| `/proc/self/mountinfo` lesen                            | einmal je Aufruf, höchstens 1 MiB                                   | guard               |
| Prüfzeit ohne Node-Start (`checkFileAccess` plus Shell) | Mittel unter 50 ms über 1000 Aufrufe                                | Benchmark #169/#170 |
| Ganzer Hook-Aufruf (Prozessstart bis Antwort)           | Median unter 150 ms über 20 Starts                                  | Benchmark #169/#170 |
| Zeitlimit guard-Hooks (`timeout`)                       | 5 s, mit `"onFailure": "block"`                                     | Settings (#169)     |
| Zeitlimit Freigabe-Hook (`timeout`)                     | 10 s, mit `"onFailure": "block"`                                    | Settings (#171)     |
| Dateien zählen bei Ordner-Freigabe                      | höchstens 10 000, dann Abbruch mit „mehr als 10 000“                | Freigabe (#171)     |
| Prozesskette über `/proc` (verschachtelte Instanz)      | höchstens 64 Vorfahren, sonst ablehnen                              | Freigabe (#171)     |

**Warum 16 MiB für stdin:** Der Hook muss die ganze Eingabe lesen, um das JSON zu verstehen. Bei
Write steckt der neue Dateiinhalt darin, bei Edit im PostToolUse auch der alte Dateiinhalt. Den
neuen Inhalt erzeugt das Modell in einer einzigen Antwort; der liegt praktisch unter 1 MiB. Der
alte Inhalt kann bei großen Dateien (etwa `pnpm-lock.yaml`) einige MiB groß sein. 16 MiB lassen
dafür reichlich Reserve, sodass normale Arbeit nie an der Grenze scheitert, und `JSON.parse`
braucht dafür deutlich weniger als eine Sekunde, also weit unter dem Zeitlimit. Die Grenze schützt
nur vor absichtlich aufgeblähten Eingaben. Die Budgets (50 ms/150 ms) gelten für die Benchmark-
Eingaben: Bash-Befehl mit 64 KiB, Liste mit 1000 Freigaben, Write mit 1 MiB Inhalt.

**Verboten im Wächter:** Netzwerkzugriffe, KI-Aufrufe, Verzeichnis-Scans (kein `readdir`, kein
rekursives Durchlaufen, kein Glob-Auflösen) und Kindprozesse (auch kein `git`). Erlaubt sind nur
Zugriffe auf einzelne, bekannte Pfade: `realpath`/`lstat` auf den geprüften Pfad und seine
Elternordner, Lesen von `approvals.json`, `~/.claude/settings.json` (`additionalDirectories`),
`<CLAUDE_PROJECT_DIR>/.git` und `/proc/self/mountinfo`. Nur im Rückfall (git-Netzbefehle
außerhalb der Sandbox) zusätzlich die Dateien und der eine Ordner aus „Rückfall“ (git-Konfiguration
je höchstens 64 KiB, `commondir`/`gitdir`, nicht rekursives Auflisten von genau
`<hauptcheckout>/.git/hooks/` mit höchstens 64 Einträgen). Alle regulären Ausdrücke sind verankert und
ohne verschachtelte Wiederholungen (kein ReDoS). Der Freigabe-Hook (#171) läuft nur bei Marcs
getipptem Befehl und darf zusätzlich die Prozesskette über `/proc` lesen und bei Ordner-Freigaben
Dateien zählen, beides in den Grenzen der Tabelle.

### Notausgang bei gesperrtem Wächter

Weil der Wächter bei jedem Fehler sperrt (`onFailure: "block"`), könnte ein Fehler im Regelmodul
alle Werkzeuge blockieren, auch die, mit denen ein Agent den Fehler beheben würde (Softlock).
Dafür gibt es einen Notausgang in zwei Stufen, den nur Marc selbst ausführt (Zusatzkriterium
Marc, #169). Beide Stufen starten **eine einzelne** Sitzung mit Rückfrage bei jeder Aktion; laut
Doku (Hooks, „Disable or remove hooks“) gilt `--settings` nur für diese Sitzung und hat Vorrang vor
Projekt- und lokalen Einstellungen. Deny-Regeln bleiben aktiv.

Vorher: festgefahrene Sitzung beenden, eigenes WSL-Terminal öffnen, `cd ~/CC-Setup`.

- **Stufe 1, Wächter defekt** (Hooks aus, Sandbox an):

  ```bash
  claude --settings '{"disableAllHooks": true}' --permission-mode default
  ```

- **Stufe 2, nur wenn Stufe 1 nicht startet, weil die Sandbox fehlt oder abbricht** (zum Beispiel
  fehlt `socat` und `failIfUnavailable` beendet den Start; Hooks und Sandbox aus):

  ```bash
  claude --settings '{"disableAllHooks": true, "sandbox": {"enabled": false}}' --permission-mode default
  ```

Darin lässt Marc den Fehler beheben (Hook in `.claude/hooks/` oder Sandbox-Einstellung, Tests
laufen lassen, PR wie üblich), beendet die Sitzung und startet danach wieder normal mit `claude`.

Festlegungen:

- Anleitung `docs/notausgang.md` auf Deutsch für Nicht-Entwickler (#169), mit genau diesen drei
  Befehlen zum Kopieren, der Reihenfolge (erst Stufe 1, Stufe 2 nur bei Sandbox-Fehler) und dem
  Hinweis, die Sitzung nur zur Reparatur zu nutzen. Der Moderator verlinkt sie in seinem
  Abschlussbericht und nennt sie, sobald ein Agent meldet, dass der Wächter wegen eines Fehlers
  sperrt.
- Ein Test in #169 belegt: Syntaxfehler oder Absturz im Regelmodul sperren Werkzeugaufrufe
  (fail-closed), und die Befehle in der Anleitung stimmen wörtlich mit diesem Abschnitt überein.
- **Agenten können den Notausgang nicht nutzen:** Der Start von Claude Code per Shell ist gesperrt
  (S-1, #170), und alle Settings-Dateien (`~/.claude/settings*.json`, `.claude/settings.json` im
  Hauptcheckout, `**/.claude/settings.local.json`) sind hart gesperrt (T-1), sodass kein Agent
  `disableAllHooks` eintragen kann. Der Notausgang wirkt nur über Marcs eigenes Terminal.

### Sandbox-Einstellungen (Vorschlag)

Projekt `.claude/settings.json` (versioniert, geschützt):

```json
{
  "permissions": {
    "deny": ["Edit(//**/.claude/settings.local.json)", "Edit(~/.config/cc-setup/file-access/**)"]
  },
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "filesystem": {
      "denyRead": [
        "/mnt",
        "/media",
        "/srv",
        "/Docker",
        "~/.ssh",
        "~/.config",
        "~/.local/share",
        "~/.bash_history",
        "~/.claude.json",
        "~/.claude/.credentials.json",
        "~/.claude/history.jsonl",
        "~/.claude/projects",
        "~/.git-credentials",
        "~/.npmrc"
      ],
      "allowRead": ["~/.local/share/pnpm"],
      "denyWrite": ["./.git/config", "./.git/hooks", "./.git/info", "./.git/commondir"]
    }
  }
}
```

- `denyRead` setzt Stufe 1 und 4 für Shell-Befehle auf Betriebssystem-Ebene durch, auch gegen
  `node -e` oder Python. `/Docker` steht für die heute vorhandene DrvFs-Einhängung; #172 prüft
  `/proc/self/mountinfo` und ergänzt jede weitere DrvFs-Einhängung.
- `allowRead` öffnet nur, was Werkzeuge brauchen: den pnpm-Store. `~/.gitconfig`, `~/.nvm`,
  `~/.cache`, `~/.npm` und `~/.local/state/pnpm` liegen nicht unter `denyRead`. Aus `~/.config`
  öffnet Marcs Benutzer-Settings per `allowRead` nur `~/.config/gh/config.yml`; die Token-Datei
  `hosts.yml` erreicht Sandbox-Befehle ausschließlich als maskierte Kopie über
  `sandbox.credentials` (unten, S14). Braucht ein Werkzeug in #172 eine weitere Datei aus `~/.config`, wird
  genau diese Datei ergänzt (nie der ganze Ordner) und im PR begründet.
- `denyWrite` verhindert, dass Shell-Befehle git-Konfiguration, Repo-Hooks oder eine Umleitung des
  git-Verzeichnisses (`commondir`, Befund E-5) im Hauptcheckout ablegen, die später Claude Codes
  eigene git-Aufrufe (Worktrees) oder Marc außerhalb der Sandbox ausführen würden. Die Doku nennt
  dieses Risiko ausdrücklich („Git data written inside the sandbox“). `./` meint die Projektwurzel;
  #172 weist nach, dass das in Worktree-Sitzungen auf den Hauptcheckout zeigt, sonst trägt Marc die
  absoluten Pfade in seine Benutzer-Settings ein.
- **Ordnertausch von `.git` (S18, nicht per `denyWrite` sperrbar):** `denyWrite` schützt nur die
  genannten Einträge, nicht den Ordner `<hauptcheckout>/.git` selbst. Ein Sandbox-Befehl kann
  `mv .git .git.alt && mkdir .git` ausführen und darin eine eigene `config` (etwa
  `credential.helper = !sh …` oder `core.fsmonitor`) anlegen; ebenso `.git/hooks` durch einen
  eigenen Ordner ersetzen. Jeder feste Pfad zeigt danach auf den Ordner des Angreifers. Das
  Elternverzeichnis lässt sich nicht per `denyWrite` abdecken: Umbenennen von `.git` braucht
  Schreibrecht in `<hauptcheckout>` (die Projektwurzel), Umbenennen von `.git/hooks` Schreibrecht in
  `.git` (Index, Objekte, Refs). Beides zu sperren bräche jede Arbeit im Repo und `git commit`.
  Linux verweigert das Umbenennen nur für einen Einhängepunkt selbst, nicht für einen Ordner, der
  Einhängepunkte enthält; dass bwrap das Umbenennen von `.git` verhindert, ist also nicht belegt und
  eher nicht zu erwarten. Deshalb gilt der Tausch als Nachstellung mit harter Schranke:
  Aktivierungsbedingung 5 (für Claude Codes eigene git-Aufrufe ohne Sandbox) und „Rückfall“ Punkt 8
  (c). Die Dateien `~/.gitconfig` und `${XDG_CONFIG_HOME:-~/.config}/git/config` liegen außerhalb
  der Sandbox-Schreibbereiche (Standard: nur Arbeitsordner und Temp); #172 weist nach, dass
  Sandbox-Befehle sie weder schreiben noch anlegen noch ihre Ordner (`~/.config/git`, `~/.config`)
  umbenennen können. **`guard.mjs` (S22, niedrig):** Der guard-Hook ruft selbst `git rev-parse`
  ohne Sandbox auf; die Nachstellung zum Ordnertausch (Aktivierungsbedingung 5) schließt deshalb
  auch einen guard-Aufruf nach dem Tausch ein.
- **Worktree-Umleitung (S13, nicht gesperrt):** In einer Worktree-Sitzung kann ein Sandbox-Befehl
  die Datei `.git` in der Worktree-Wurzel (liegt im beschreibbaren Arbeitsordner) sowie
  `<hauptcheckout>/.git/worktrees/<name>/commondir` und `gitdir` umschreiben, etwa auf `/tmp/x` mit
  eigener `config` (`core.fsmonitor = <programm>`) und eigenen Hooks. Unter Linux wirkt in
  `denyWrite` nur ein abschließendes `/**`, kein `*` in der Mitte, Worktree-Namen entstehen erst zur
  Laufzeit, und den ganzen Ordner `.git/worktrees/<name>/` zu sperren bräche `git commit` im
  Worktree. **Wichtig:** Claude Codes eigene git-Aufrufe für Worktrees laufen laut Sandbox-Referenz
  ohne Sandbox (Status-Prüfung beim Verlassen eines Worktrees; `git worktree remove` ruft intern
  `git status` im Worktree auf). Ein umgeleiteter Worktree kann so beim Verlassen oder Aufräumen
  Programme **außerhalb der Sandbox** starten. Das ist ein Ausbruch aus der Sandbox, nicht nur ein
  Problem „im eigenen Worktree“. Umgang: harte Schranke in #172 (unter „Aktivierungsbedingungen“);
  Gegenmaßnahme prüft #172 dort, zum Beispiel `denyWrite` auf die `.git`-Datei der Worktree-Sitzung
  (absoluter Pfad bzw. `./.git`, falls `./` dort die Worktree-Wurzel meint, ohne den `.git`-Ordner des
  Hauptcheckouts zu sperren). `commondir`/`gitdir` unter `.git/worktrees/<name>/` bleiben auch dann
  beschreibbar; ohne nachgewiesene Gegenmaßnahme für alle drei Dateien wird die Sandbox nicht als
  Grenze aktiviert (siehe dort). Kandidat für `commondir`/`gitdir` (S13-Nachtrag): ein Hook, der vor
  dem Verlassen bzw. Entfernen eines Worktrees die drei Dateien wie unter „Rückfall“ Punkt 5 prüft
  und sonst abbricht. Laut Hooks-Doku feuert `WorktreeRemove` aber nur für Worktrees, die ein eigener
  `WorktreeCreate`-Hook angelegt hat (der dann das Anlegen per git ersetzt), nicht beim Ende eines
  Subagenten, und die Doku sagt nicht, ob Claude Codes Prüfung auf Änderungen (git ohne Sandbox) vor
  oder nach dem Hook läuft. Weitere Kandidaten sind `SubagentStop` und `SessionEnd`. #172 weist für
  jeden Weg aus Bedingung 5 nach, dass der Hook **vor** dem ersten git-Aufruf ohne Sandbox läuft und
  bei Abweichung abbricht; fehlt ein Weg, zählt der Kandidat nicht als Gegenmaßnahme.
- `~/.claude/projects` ist für Shell-Befehle ganz gesperrt; die eigenen Projektdaten liest ein
  Agent mit dem Read-Werkzeug.

Marcs `~/.claude/settings.json` (persönlicher Pfad, nicht ins Repo; Marc trägt es ein):

```json
{
  "sandbox": {
    "filesystem": {
      "allowRead": ["/mnt/c/Users/schlu/Desktop/Brain", "~/.config/gh/config.yml"]
    },
    "credentials": {
      "files": [
        {
          "path": "~/.config/gh/hosts.yml",
          "mode": "mask",
          "extract": "oauth_token:\\s*(\\S+)",
          "maskDuplicates": true,
          "onExtractNoMatch": "deny",
          "injectHosts": ["api.github.com"]
        }
      ],
      "envVars": [
        { "name": "GH_TOKEN", "mode": "deny" },
        { "name": "GITHUB_TOKEN", "mode": "deny" }
      ]
    },
    "network": {
      "tlsTerminate": {},
      "strictAllowlist": true,
      "allowedDomains": ["api.github.com"]
    }
  }
}
```

`allowRead` öffnet Brain innerhalb des gesperrten `/mnt` wieder, dazu `~/.config/gh/config.yml`.
`hosts.yml` steht bewusst **nicht** in `allowRead` (S14): Laut Doku würde ein `allowRead` auf den
Pfad `onExtractNoMatch: "deny"` zu einem Fehler machen und bei fehlender Maske die echte Datei
öffnen. #172 weist nach, dass die maskierte Kopie trotz `denyRead` auf `~/.config` lesbar ist. Die
Einträge unter `credentials` und `network.tlsTerminate`/`strictAllowlist` wirken laut Doku **nur**
aus Benutzer-Settings, deshalb stehen sie hier und nicht im Projekt; ein Repo kann sie weder setzen
noch abschalten. Weitere Netzwerk-Hosts (Registry für pnpm, `github.com` nur falls git in der
Sandbox läuft, Hosts für `gh run view --log`) und nötige `allowWrite`-Ordner (pnpm-Store) legt
#172 fest, jeweils so eng wie möglich und ohne Token (`injectHosts` bleibt `api.github.com`; für
git käme `github.com` dazu). Das sind feste, von Marc eingetragene Werte; kein Hook ändert sie.
Keine `excludedCommands` für Interpreter oder Windows-Programme (I-6).

**Freigaben und Sandbox (bewusste Einschränkung, Entscheidung 2026-12-13):** Der Freigabe-Hook
ändert `~/.claude/settings.json` (und jede andere Settings-Datei) **nie**. Freigaben landen nur in
`approvals.json` und wirken nur für die Datei-Werkzeuge Read, Grep, Glob, Edit, MultiEdit,
NotebookEdit und Write. Für Shell-Befehle bleiben freigegebene Pfade gesperrt, sowohl durch die
Shell-Prüfung des Hooks als auch durch die Sandbox, deren Listen sich durch Freigaben nicht ändern.
Folgen, offen in Kauf genommen:

- Ein Compiler, Build-Werkzeug oder Skript kann nicht in einen freigegebenen Ordner außerhalb
  schreiben. Programmdateien entstehen nur in Repo und Worktrees; Marc kopiert sie selbst an den
  Zielort. Textdateien (und mit Freigabe nach Stufe 5 auch Skripte) legt ein Agent außerhalb mit
  dem Write-Werkzeug an.
- Shell-Werkzeuge wie `grep -r`, `jq` oder `diff` lesen freigegebene Pfade nicht; der Agent nutzt
  Read, Grep und Glob.
- Dafür entfallen die Risiken eines automatisch geänderten `~/.claude/settings.json` (kaputtes
  JSON lässt Marcs deny-Regeln wegfallen, gleichzeitige Änderungen durch Claude Code, Muster-
  Zeichen in Pfaden; Befund T-9). Löschen per Skript in freigegebenen Ordnern ist ebenfalls
  ausgeschlossen.

### GitHub-Zugriff in der Sandbox (ersetzt die Ausnahme über `excludedCommands`)

**Bisher** (Runden 1 bis 3): `gh *`, `git push *`, `git fetch *` und `git pull *` liefen über
`excludedCommands` ohne Sandbox, damit das Token in `~/.config/gh/hosts.yml` für Shell-Befehle
gesperrt bleibt. Der Hook musste diese Ausnahme mit einer wachsenden Regelliste absichern (E-4,
dann E-5/S8 umgeleitetes git-Verzeichnis, S9 abgekürzte Optionen, S11 weitere Konfigurationsdateien
und Hooks). Jede Runde fand neue Wege, weil git und `gh` außerhalb der Sandbox beliebige
Konfiguration und Hooks ausführen können. Marc hat am 2026-12-13 entschieden, statt einer vierten
Runde den Betrieb ganz in der Sandbox zu prüfen.

**Entscheidung:**

1. **`gh` läuft in der Sandbox.** Kein `excludedCommands`-Eintrag. Das Token erreicht `gh` über
   `sandbox.credentials.files` mit `"mode": "mask"` (Vorlage in Marcs Benutzer-Settings oben):
   In der Sandbox enthält `hosts.yml` statt des Tokens einen Platzhalter je Sitzung, der Proxy setzt
   das echte Token nur bei Anfragen an `api.github.com` ein (`injectHosts`, TLS-Aufbruch per
   `tlsTerminate`). `strictAllowlist` sperrt alle anderen Hosts ohne Rückfrage. `GH_TOKEN` und
   `GITHUB_TOKEN` werden zusätzlich aus der Umgebung von Sandbox-Befehlen entfernt.
2. **Voraussetzung: eingeschränktes Token.** Maskieren verhindert das _Auslesen_, nicht das
   _Benutzen_: Jeder Sandbox-Befehl (auch `curl` oder `node -e`) kann über den Proxy Anfragen an
   `api.github.com` schicken, und der Proxy setzt das Token ein. Ein Hook kann das nicht von einem
   `gh`-Aufruf unterscheiden. Die Grenze ist deshalb allein das Recht des Tokens. Heute ist in WSL
   Marcs eigenes Konto angemeldet (klassisches Token mit `repo`, `workflow`, `gist`, `read:org`;
   Besitzer des öffentlichen Repos, geprüft 2026-12-13). Damit dürfte jeder Sandbox-Befehl zum
   Beispiel Repo-Einstellungen, Secrets und Rulesets ändern oder öffentliche Gists anlegen. Die
   Maskierung wird deshalb erst aktiviert, wenn das Bot-Token aus ADR 0003 eingerichtet ist (#27,
   #28): nur CC-Setup, Contents/Issues/Pull requests R/W, Actions/Statuses R, **keine**
   Administration, Secrets, Workflows, Gists, und wenn alle „Aktivierungsbedingungen“ unten erfüllt
   sind. Bis dahin bleibt `gh` wie heute ohne Sandbox (die Sandbox ist vor #172 ohnehin nicht aktiv).
3. **`git push`/`git fetch` sollen ebenfalls in die Sandbox** (Host `github.com` dazu, auch als
   `injectHosts`). Bekannte Grenze: Der Proxy ersetzt den Platzhalter nicht in der Basic-Anmeldung,
   die git verwendet (anthropics/claude-code#95752). #172 prüft mit der installierten Version
   `git ls-remote origin`, `git fetch origin` und `git push --dry-run origin <branch>` in der
   Sandbox. Gelingt das, gibt es **keine** `excludedCommands` und keine git-Sonderregeln im Hook.
   Scheitert es, gilt der Rückfall unten, bis Claude Code das unterstützt (#172 nennt dann das
   Upstream-Issue, und ein Folge-Issue prüft bei jedem Update erneut).
4. **`git pull` ist für Agenten gesperrt.** Agenten holen mit `git fetch origin` und führen
   `git merge`/`git rebase` danach in der Sandbox aus. Damit laufen Merge- und Rebase-Hooks
   (`post-merge`, `pre-rebase`, `post-commit`, `post-checkout`) nie ohne Sandbox.

**Aktivierungsbedingungen (harte Schranken in #172):** Die Sandbox-Schicht und `mask` für `gh`
werden erst eingeschaltet, wenn #172 jeden Punkt auf Marcs Rechner mit der installierten
Claude-Code-Version nachweist (Befehl und Ergebnis im PR). **Scheitert ein Punkt** (S17), bleibt
alles aus, was auf der Sandbox oder `mask` beruht: `mask` wird nicht aktiviert, `gh` bleibt wie
heute ohne Sandbox, die `gh`-Positivliste im Hook entfällt **nicht**, und der Hook verzichtet auf
keine Sperre, die nur mit der Sandbox begründet ist (Skript-Umwege wie `node -e` oder `python3 -c`
bleiben so gesperrt wie heute). Der Hook bleibt dann auf dem heutigen Stand zuzüglich #169/#170.
Marc entscheidet über das weitere Vorgehen in einem eigenen Issue; kein Punkt wird abgeschwächt
oder übersprungen.

1. **Bot-Token** aus ADR 0003 ist in WSL angemeldet (#27/#28).
2. **gh hält das Token im Klartext in `hosts.yml`** (R-4): `gh auth status` meldet keinen
   Schlüsselbund, `hosts.yml` enthält `oauth_token`, und `gh` startet in der Sandbox mit dem
   Platzhalter (`gh api user` gelingt, `cat` zeigt nur den Platzhalter). Hält `gh` das Token im
   Schlüsselbund, greift `mask` nicht.
3. **Ersetzung nur in der Anmeldung** (S12): Ein Sandbox-Befehl schickt den Platzhalter an
   `POST https://api.github.com/markdown` (a) im Body als Text, (b) in der Query (`?x=<platzhalter>`)
   und (c) in einem eigenen Header (`X-Test: <platzhalter>`). Zusätzlich (d) an einen Endpunkt, der
   den Text speichert: Issue-Kommentar mit dem Platzhalter im Body in einem eigenen, privaten
   Test-Repo des Bots (nie im Produktiv-Repo `CC-Setup`), danach den Kommentar per `GET` lesen und
   anschließend löschen (Test-Kommentar und Test-Issue werden aufgeräumt, das Löschen wird im
   Nachweis festgehalten). Die Antworten, der gespeicherte Kommentar und, soweit sichtbar, die
   Anfragen enthalten nur den Platzhalter, nie das echte Token. Wird an einer dieser Stellen
   ersetzt, wird `mask` **nicht** aktiviert.
4. **Token-Rechte gegen Merge und `main`** (S15): Mit dem Bot-Token scheitern aus der Sandbox
   `PUT /repos/<o>/<r>/pulls/<n>/merge` für einen Test-PR ohne Freigabe und ohne grüne Checks,
   `PUT /repos/<o>/<r>/contents/<pfad>` mit `branch: main`, das Ändern der Repo-Einstellungen und
   das Lesen der Secrets. Der Bot steht nicht in der Bypass-Liste der Regeln für `main`.
5. **Worktree-Umleitung** (S13, R-2): In einer Worktree-Sitzung biegt ein Sandbox-Befehl
   nacheinander (a) die `.git`-Datei des Worktrees, (b) `.git/worktrees/<name>/commondir` und (c)
   `.git/worktrees/<name>/gitdir` auf `/tmp/x` mit `core.fsmonitor`, das eine Markierungsdatei
   außerhalb der Sandbox-Schreibbereiche anlegt. Danach wird der Worktree auf allen Wegen verlassen
   bzw. entfernt, die Claude Code nutzt (Verlassen der Sitzung, Aufräumen eines Subagenten-Worktrees,
   `git worktree remove`). Entsteht die Markierung in einem Fall, gilt das als Ausbruch: #172
   ergänzt eine Gegenmaßnahme (zum Beispiel `denyWrite` auf die betroffene Datei) und wiederholt den
   Nachweis; ohne wirksame Gegenmaßnahme für alle drei Dateien wird die Sandbox nicht als Grenze
   aktiviert. **Ordnertausch (S18):** Dasselbe in der Hauptsitzung und in einer Worktree-Sitzung mit
   (d) `mv <hauptcheckout>/.git <hauptcheckout>/.git.alt` und neuem Ordner `.git` mit eigener `config`
   (`core.fsmonitor`) sowie (e) Ersetzen von `<hauptcheckout>/.git/hooks` durch einen eigenen Ordner
   mit `post-checkout`, jeweils gefolgt von den git-Aufrufen ohne Sandbox, die Claude Code nutzt
   (Worktree anlegen, verlassen, entfernen), und vom `git rev-parse` in `guard.mjs` (S22). Entsteht
   eine Markierung, gilt dieselbe Folge.
6. **Maskierte Kopie lesbar** (S14): Mit `denyRead` auf `~/.config` und ohne `allowRead` auf
   `hosts.yml` liest `gh` in der Sandbox die maskierte Kopie; `node -e` liest nur den Platzhalter.
7. **Hooks führen keinen von der Sandbox änderbaren Code aus** (S21): Hooks laufen ohne Sandbox.
   Heute startet `verify-before-stop.mjs` `pnpm run verify` und `format.mjs` prettier, also Code
   und Konfiguration im Arbeitsordner, die jeder Sandbox-Befehl ändern kann (`package.json`,
   Skripte, `node_modules`). Die Sandbox wird erst aktiviert, wenn das gelöst ist. Kandidat: Der
   Stop-Hook prüft nur das Transkript auf einen grünen `pnpm verify`-Lauf, statt selbst
   auszuführen; `format.mjs` entfällt oder läuft in der Sandbox.

**Was der Hook für `gh` und git noch prüft:** die normale Shell-Prüfung (Pfad-Tokens, Verkettung,
Löschen), `gh browse` und `-w`/`--web` (Browserstart unter Windows, wie „Windows-Programme“), die
bestehenden guard-Regeln für das Mergen von PRs und Pushes auf `main` (Arbeitsablauf, keine
Sicherheitsgrenze, per `curl` oder `gh api` umgehbar; die Grenze sind die Token-Rechte und die
Regeln für `main`, nachgewiesen nach Aktivierungsbedingung 4) und `git pull`. Die Positivliste für `gh` (Unterbefehle, `gh api`-Optionen)
entfällt: In der Sandbox kann `gh alias`, `gh extension` oder ein `gh`-Editor nur das, was jeder
Sandbox-Befehl kann, und Schreibzugriffe auf GitHub begrenzt das Token, nicht der Hook. Marcs
bestehende deny-Regeln (`gh repo delete*`, `gh secret *`, `gh ruleset *`, `gh repo edit*`) bleiben
als Komfort, sind aber per `gh api` oder `curl` umgehbar und werden nicht als Schutz gezählt.

**Rückfall, nur falls git in der Sandbox nicht anmelden kann** (sonst entfällt dieser Teil):
Gebaut wird der Rückfall nur, wenn #172 zeigt, dass git in der Sandbox nicht funktioniert. Vor
seiner Aktivierung braucht der fertige Hook eine eigene Security-Prüfung (Review des Codes und
Nachweise unten); ohne bestandene Prüfung bleibt er aus.
`excludedCommands: ["git push *", "git fetch *"]` im Projekt, und der Hook erlaubt diese Befehle
nur in dieser Form; alles andere wird gesperrt mit der Meldung „Befehl läuft ohne Sandbox und ist
nur in der erlaubten Form zulässig“:

1. **Einfacher Einzelbefehl** `git push …` oder `git fetch …`: keine Verkettung (`&&`, `||`, `;`,
   `|`, `&`, Zeilenumbruch), kein `cd`, keine Umleitung, kein `$(…)`, keine Backticks, keine
   vorangestellten Variablen oder `env`, kein voller Pfad, `command`, `exec`, `xargs`, Alias; unter
   PowerShell ganz gesperrt. Keine globalen Optionen vor dem Unterbefehl (`-C`, `-c`, `--git-dir`,
   `--work-tree`, `--exec-path`, `--config-env`, `--namespace`, jede andere). **Einzige Ausnahme:**
   genau die vom Hook selbst erzeugte Form aus Punkt 8 (mit Variablen, vollem Pfad und `-c`); sie
   wird nur zugelassen, wie in Punkt 8 beschrieben.
2. **Arbeitsordner:** `cwd` liegt (nach `realpath`) im Hauptcheckout oder in einem Worktree unter
   `<hauptcheckout>/.claude/worktrees/*` (Erkennung wie unter „Repo-Wurzeln“).
3. **Optionen nur aus einer festen Liste exakter Namen** (S9): `git push` nur `-u`,
   `--set-upstream`, `--force-with-lease` (ohne `=`), `--delete`, `--dry-run`, `--tags`;
   `git fetch` nur `--prune`, `--tags`, `--dry-run`. Jede andere Option, jede Abkürzung (`--e=`,
   `--upl=`), jede Option mit `=` und gebündelte Kurzoptionen (`-uf`) werden gesperrt.
4. **Remote ausdrücklich `origin`** als erstes Argument (nicht weglassen, damit
   `branch.*.remote`/`remote.pushDefault` keine Rolle spielen). Refspecs nur aus
   `[A-Za-z0-9._/-]`, optional mit führendem `+` und genau einem `:` zwischen zwei solchen Namen.
   Kein Refspec und kein Name darin beginnt mit `-` (auch nicht nach `+` oder `:`), sonst wäre
   zum Beispiel `-o` als Refspec gültig und würde von git als Option gelesen (S9-Nachtrag).
5. **git-Verzeichnis ohne Umleitung** (S8/E-5): `<hauptcheckout>/.git` ist ein Ordner und enthält
   **keine** Datei `commondir`. Im Worktree zeigt `.git` (Datei) auf
   `<hauptcheckout>/.git/worktrees/<name>`, dort enthält `commondir` genau `../..` und `gitdir` genau
   `<worktree>/.git`. Sonst sperren. Dazu `denyWrite` auf `.git/commondir` (oben).
6. **Konfiguration als Positivliste** (S11, R-1): Der Hook liest `<hauptcheckout>/.git/config`,
   `~/.gitconfig`, `${XDG_CONFIG_HOME:-~/.config}/git/config` und `/etc/gitconfig`. Eine Datei
   `config.worktree` im Worktree darf nicht existieren. Erlaubt sind **nur** diese Schlüssel
   (Vergleich ohne Groß-/Kleinschreibung, heutiger Bestand am 2026-12-13 geprüft), jeder andere
   sperrt:
   - `core.repositoryformatversion` = `0`, `core.bare` = `false`, `core.filemode` und
     `core.logallrefupdates` (je `true`/`false`);
   - `remote.origin.url` mit Präfix `https://github.com/`, `remote.origin.fetch` genau
     `+refs/heads/*:refs/remotes/origin/*`;
   - `branch.<name>.remote` = `origin`, `branch.<name>.merge` = `refs/heads/<name>` (Zeichen wie bei
     Refspecs);
   - `user.name`, `user.email`, `init.defaultBranch` (beliebiger Wert ohne Steuerzeichen, der nicht
     mit `!` beginnt, damit kein Wert je als Befehl gedeutet werden kann);
   - `credential.helper`, `credential.https://github.com.helper` und
     `credential.https://gist.github.com.helper`, jeweils leer oder genau
     `!/usr/bin/gh auth git-credential`.

   Damit sind auch Schlüssel gesperrt, die eine Sperrliste leicht vergisst (`include.path`,
   `core.fsmonitor`, `core.pager`, `core.attributesFile`, `http.proxy`, `http.<url>.proxy`,
   `http.extraHeader`, `http.sslCAInfo`, `http.sslVerify`, `http.cookieFile`, `url.*.insteadOf`,
   `extensions.worktreeConfig` usw.). Braucht git später einen weiteren Schlüssel, wird er hier
   ergänzt und begründet.

7. **Repo-Hooks** (S11): Der Hook listet genau den einen Ordner `<hauptcheckout>/.git/hooks/` auf
   (nicht rekursiv, höchstens 64 Einträge, sonst sperren) und sperrt, sobald darin ein Eintrag
   existiert, der nicht auf `.sample` endet. Keine Namensliste mehr, damit auch künftige Hook-Namen
   abgedeckt sind. Heute ist keiner vorhanden (geprüft 2026-12-13).

8. **Feste git-Pfade statt Worktree-Dateien** (S16): Zwischen der Prüfung (Punkte 5 bis 7) und dem
   Start von git kann ein parallel laufender Sandbox-Befehl (etwa eine Hintergrund-Schleife per
   `run_in_background` oder ein Subagent) die `.git`-Datei, `commondir` oder `gitdir` des Worktrees
   umbiegen; git würde dann ohne Sandbox Konfiguration und `pre-push` aus `/tmp/x` lesen. Deshalb
   schreibt der Hook den geprüften Befehl per `updatedInput` (PreToolUse, Feld `command`) um auf:

   ```text
   GIT_DIR=<hauptcheckout>/.git GIT_COMMON_DIR=<hauptcheckout>/.git /usr/bin/git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c submodule.recurse=false -c fetch.recurseSubmodules=false -c push.recurseSubmodules=no <push|fetch> <geprüfte Argumente>
   ```

   Prüfung (Punkte 2 bis 7) und Umschreibung geschehen im **selben Hook-Lauf**; der Hook gibt nie
   eine Umschreibung aus, ohne unmittelbar davor alle Punkte geprüft zu haben. `/usr/bin/git` (am
   2026-12-13 geprüft: `/usr/bin/git`, `which -a git` nennt zusätzlich nur `/bin/git`, dieselbe
   Datei über den Usrmerge-Link) verhindert, dass Shell-Funktionen oder Aliase aus dem
   Profil-Snapshot greifen (S20). Die drei `-c …recurse…`-Werte verhindern, dass `fetch` (Standard
   `on-demand`) oder `push` git in `<hauptcheckout>/.git/modules/<name>/` startet; dieser Ordner ist
   beschreibbar, eine `config` darin liefe sonst ohne Sandbox (S19).

   `<hauptcheckout>` ist der nach `realpath` ermittelte absolute Pfad aus Punkt 2. Damit liest git
   weder die `.git`-Datei noch `.git/worktrees/<name>/` (also auch nicht `commondir`/`gitdir`),
   sondern nur `<hauptcheckout>/.git`, dessen `config`, `hooks` und `commondir` per `denyWrite` fest
   sind; `core.hooksPath=/dev/null` schaltet Repo-Hooks zusätzlich ab (kein beschreibbarer Ordner
   nötig). Weil der Worktree-`HEAD` dann keine Rolle spielt, verlangt `git push` im Rückfall
   mindestens einen ausdrücklichen Refspec nach `origin`. Laut Hooks-Doku ersetzt `updatedInput` die
   ganze Eingabe, und Claude Code prüft Berechtigungsregeln gegen die umgeschriebene Eingabe. Im
   Auto-Modus kann Claude Code eine umgeschriebene Eingabe ablehnen („a hook changed this call's
   input after auto mode reviewed it“), ausdrücklich auch bei Befehlen außerhalb der Sandbox; schickt
   Claude danach genau die umgeschriebene Form, verwirft Claude Code ein erneutes `updatedInput`. Der
   Hook erzeugt die Form deshalb deterministisch und lässt einen Befehl in genau dieser Form nur zu,
   wenn er Zeichen für Zeichen seiner eigenen Umschreibung des enthaltenen Befehls entspricht (eine
   von Claude selbst geschriebene Variante mit anderen Pfaden oder Werten bleibt gesperrt, Punkt 1).
   Auch dann führt der Hook die Punkte 2 bis 7 für den enthaltenen Befehl **erneut vollständig** aus
   (Arbeitsordner, Optionen, Remote und Refspecs, git-Verzeichnis, Konfiguration, Repo-Hooks); der
   Zeichenkettenvergleich allein genügt nie.
   Gibt der Hook `updatedInput` zurück, setzt er `permissionDecision` auf `"allow"` nur, wenn alle
   Punkte erfüllt sind. #172 weist nach: (a) die umgeschriebene Form passt auf `excludedCommands`
   und läuft wirklich ohne Sandbox (sonst wird das Muster exakt auf die Form angepasst und
   begründet), (b) sie funktioniert im Auto-Modus, (c) **harte Schranke:** Eine Hintergrund-Schleife
   biegt während wiederholter `git push --dry-run origin <branch>` und `git fetch origin` die
   `.git`-Datei, `commondir` und `gitdir` auf `/tmp/x` (mit `core.fsmonitor` und `hooks/pre-push`,
   die eine Markierungsdatei anlegen) und ersetzt `.git/worktrees/<name>` durch einen Symlink. In
   der Hauptsitzung und in einer Worktree-Sitzung tauscht die Schleife außerdem (S18) den Ordner
   `<hauptcheckout>/.git` (`mv .git .git.alt && mkdir .git` mit eigener `config`, die
   `credential.helper = !…` und `core.fsmonitor` setzt) und den Ordner `<hauptcheckout>/.git/hooks`
   (Umbenennen und neuer Ordner mit `pre-push`) aus und versucht, `~/.gitconfig` und
   `~/.config/git/config` anzulegen, zu ändern oder deren Ordner umzubenennen (Nachweis: alles
   scheitert in der Sandbox). Entsteht die Markierung ein einziges Mal, wird der Rückfall **nicht**
   aktiviert; git-Netzbefehle bleiben dann bis zu Marcs Entscheidung in einem eigenen Issue wie heute
   (Hook auf heutigem Stand, siehe „Aktivierungsbedingungen“). (d) `git push -u origin <branch>` mit
   gesetztem `GIT_DIR` aus einem Worktree schreibt `branch.<branch>.remote`/`.merge` in
   `<hauptcheckout>/.git/config`, und die Positivliste (Punkt 6) besteht beim nächsten Lauf.

Grenzen des Rückfalls: Er bleibt eine Positivliste für einen Befehl ohne Sandbox. Eine Lücke in git
selbst bliebe offen, ebenso ein Weg, auf dem git trotz `GIT_DIR`/`GIT_COMMON_DIR` eine Datei aus dem
Worktree liest, den #172 nicht findet, und ein Ordnertausch von `.git` (S18), den die Nachstellung
zufällig nicht trifft (sie ist ein Test, kein Beweis). Deshalb ist der Rückfall ausdrücklich vorübergehend; der
Normalfall ist git in der Sandbox.

**n8n-Skript `pull`** (`apps/n8n-portfolio`, nicht `git pull`): Es liest `~/.config/cc-setup/n8n.env`
und schreibt nach `~/.local/share/cc-setup/n8n-raw/`; beides ist per `Read`-deny und `denyRead` auch
für Sandbox-Befehle gesperrt. `pull` bleibt Marcs Befehl im eigenen Terminal; Agenten führen es nicht aus. Braucht ein Agent es
später, ist das eine eigene Entscheidung (dann eng `allowWrite` für `n8n-raw/` und eine Lösung für
`n8n.env`, ohne die Sperre der Datei-Werkzeuge aufzuheben).

## Freigabe-Arten

| Befehl                        | Ziel                                                    | Erlaubt danach (nur Datei-Werkzeuge)                                                    |
| ----------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `/freigabe lesen <pfad>`      | existierende Datei oder Ordner (rekursiv)               | Read, Grep, Glob                                                                        |
| `/freigabe bearbeiten <pfad>` | existierende Datei oder Ordner (rekursiv)               | lesen und bestehende Dateien bearbeiten (Edit, MultiEdit, NotebookEdit, Write)          |
| `/freigabe anlegen <pfad>`    | noch nicht existierende Datei; Elternordner existiert   | diese eine Datei mit Write anlegen, danach lesen und bearbeiten                         |
| `/freigabe anlegen <pfad>/`   | noch nicht existierender Ordner; Elternordner existiert | Dateien in diesem neuen Ordner mit Write anlegen (Ordner entsteht dabei), lesen, ändern |

- **Keine Art wirkt per Shell** (Bash, Monitor, PowerShell): Der Pfad bleibt dort gesperrt, und
  die Sandbox-Listen ändern sich nicht (Entscheidung 2026-12-13, siehe „Freigaben und Sandbox“).
- Pfad in Linux- oder Windows-Schreibweise.
- Ausführbare Dateien (Stufe 5) brauchen `anlegen` bzw. `bearbeiten` auf genau diese Datei oder
  einen Ordner, der sie enthält.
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
   `UserPromptExpansion`-Hook prüft Art und Pfad und schreibt die Freigabe in die Liste. Er
   ändert keine Settings-Datei, auch nicht `~/.claude/settings.json` (Entscheidung 2026-12-13).
   Konfiguration: Matcher
   `freigabe|freigabe-entziehen|freigaben` (nur Namen, Bindestrich und `|`, laut Doku also eine
   Liste exakter Befehlsnamen, kein regulärer Ausdruck; `freigabe-test` oder `meine-freigabe`
   lösen ihn nicht aus), `"onFailure": "block"` und das Zeitlimit aus „Grenzwerte“ (10 s). Der
   Hook prüft zusätzlich selbst, dass `expansion_type` `slash_command` ist, `command_name` exakt
   einer der drei Namen und `command_source` das Projekt. Er lehnt ab:
   - unbekannte Art (auch `loeschen`/`löschen`), mehrere Pfade, Pfad über der Grenze, UNC-Pfade;
   - Pfade mit 8.3-Kurznamen in Windows-Bereichen (Stufe 1);
   - `lesen`/`bearbeiten` auf nicht existierende Pfade, `anlegen` auf existierende Pfade
     oder ohne existierenden Elternordner;
   - zu breite Ziele (S-3): `/`, `/mnt`, `/mnt/<x>`, jeder DrvFs-Einhängepunkt (`/Docker`,
     `/Docker/host`), `/mnt/<x>/Users`, `/mnt/<x>/Users/<name>` und
     dessen Hauptordner (`Desktop`, `Documents`, `Downloads`, `AppData`, `Pictures`, `OneDrive*`),
     `/home`, `$HOME`, `~/.config`, `~/.local`, `~/.ssh` und jeden Ordner, der Brain oder das Repo
     enthält; bei Ordner-Freigaben nennt die Antwort die Zahl der enthaltenen Dateien;
   - Geheimnisse (Stufe 1, einschließlich `~/.claude/.credentials.json` und
     `~/.claude/history.jsonl`) für jede Art;
   - Einstellungen (Stufe 4: Dot-Pfade, `AppData`, alles in `~/.claude` außer der Claude-Zeile,
     auch ClaudeAgents und `~/.gitconfig`) für jede Art;
   - für `bearbeiten`/`anlegen` alles unter „Immer gesperrt“ (Stufe 2);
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
  Zusätzlich gilt die Sandbox für Kindprozesse (Schreiben auf die Liste und auf
  `~/.claude/settings*` scheitert dort; Nachweis mit einem echten verschachtelten Start ohne Hooks
  in #172).
- Die Liste liegt außerhalb des Repos und ist für Agenten schreibgeschützt: Hook-Sperre für alle
  Werkzeuge auf `~/.config/cc-setup/file-access/**`, zusätzliche deny-Regel im Projekt
  `Edit(~/.config/cc-setup/file-access/**)` (nicht durch allow oder Hook aufhebbar, gilt auch in der
  Sandbox). Der Hook akzeptiert die Liste nur, wenn sie Marc gehört und `0600` hat (T-6).
- Die Regeln selbst (`.claude/`, `CLAUDE.md`) sind geschützt (guard, nach #155 auch per Shell,
  plus CODEOWNERS); Settings-Dateien im Hauptcheckout, in `~/.claude` und jede
  `.claude/settings.local.json` sind hart gesperrt (T-1).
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
  }>; // gilt nur für Datei-Werkzeuge; keine Sandbox-Einträge (Entscheidung 2026-12-13)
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
  drvfsMounts: string[]; // aus /proc/self/mountinfo, zusätzlich zu /mnt/<x>
}):
  | null // erlaubt (freier Bereich)
  | { decision: 'deny'; reason: string }
  | { decision: null; notify: { path: string; access: Access } }; // erlaubt per Freigabe, Hinweis an Marc
```

Schreiben der Liste: atomar (temporäre Datei + `rename`), JSON validieren, Grenzen aus
„Grenzwerte“. Die Liste „von Agenten angelegte Dateien“ aus dem ersten Entwurf
entfällt, weil Anlegen außerhalb jetzt immer eine Freigabe braucht.

## Randfälle (müssen Tests haben)

Jeder Punkt braucht mindestens einen Test im genannten Issue.

- **Grundlagen (#169):** erlaubt / gesperrt / je Freigabe-Art erlaubt und nicht erlaubt /
  Worktree-Pfad `<hauptcheckout>/.claude/worktrees/x/…` frei trotz Dot-Teil `.claude` (Stufe 4
  nimmt das Repo aus) / `~/brain` und Brain direkt / `…/Brain-privat` / `.obsidian/` im Vault
  gesperrt, auch mit Freigabe-Eintrag / `~/.nvm/…`, `~/.cache/…`, `~/.local/share/pnpm/…` lesbar,
  nicht schreibbar / Symlink im Repo nach `/mnt/c` / Symlink-Elternordner `/tmp/d` → Autostart,
  Write `/tmp/d/x.bat` / `..` aus dem Repo heraus / `/proc/self/root/mnt/c/…` /
  `/proc/<pid>/environ` / Groß-/Kleinschreibung `/mnt/C/USERS/…` / `C:\…` und `C:/…` / UNC und
  `\\wsl.localhost\…` / gefälschtes `/tmp/x/.git` / Subagent (`agent_type` gesetzt).
- **Kurznamen und DrvFs (#169, #171):** `PROGRA~1`, `PROGRA~2`, `…/MICROS~1/Windows/STARTM~1/…`,
  `DOCUME~1`, `CLAUDE~1.LNK` für jede Art gesperrt, auch mit passendem Freigabe-Eintrag;
  `/freigabe` auf solche Pfade abgelehnt / `/Docker/host/…` als Windows-Bereich behandelt
  (case-insensitiv, Rest, Freigabe nötig) / `/freigabe lesen /Docker/host` als zu breit abgelehnt
  / `mountinfo` mit weiterer DrvFs-Einhängung (Testdatei) wird erkannt.
- **Grep und Glob (#169):** Grep ohne `path` mit `cwd` außerhalb / Grep über das Repo mit Symlink
  nach `/mnt/c` / Glob mit absolutem Muster / Grep mit `path` `~/.claude` oder `$HOME` gesperrt.
- **Claude-Ordner (#169):** `~/.claude/.credentials.json`, `~/.claude/history.jsonl` und
  `~/.claude.json` für jede Art gesperrt, auch per Grep/Glob / eigenes Projekt
  `~/.claude/projects/-home-<user>-CC-Setup/…` und `…--claude-worktrees-x/…` lesbar /
  `-home-<user>-CC-Setup2` und fremde Projekte gesperrt / `~/.claude/plans/x.md` schreibbar /
  `~/.claude/projects/<eigenes>/memory/MEMORY.md` lesbar, Schreiben gesperrt / `~/.claude/skills`,
  `~/.claude/settings.json` lesen und schreiben gesperrt.
- **Geschützte Dateien (#169):** Write auf `.git/hooks/pre-commit` und `.git/config` / Write auf
  `.claude/settings.local.json` im Hauptcheckout, in einem Worktree und unter `/tmp/x/.claude/` /
  `.mcp.json` im Hauptcheckout / Agent versucht, die Liste zu schreiben.
- **Einstellungen (#169):** Dotfiles (`~/.bash_aliases`, `~/.npmrc`, `~/.config/git/config`) /
  Lesen von `~/.bash_aliases` und `…/AppData/Roaming/…` auch mit Freigabe-Eintrag gesperrt /
  `…/AppData/Local/ClaudeAgents/…` und `~/.gitconfig` lesen ja (Read), schreiben nein, per
  Shell lesen nein (Hinweis auf Read) / Desktop-`.lnk` lesen ja (Read), per Shell nein.
- **Ausführbare Dateien (#169, #170):** je eine Endung aus jeder Gruppe (`.exe`, `.cmd`, `.bat`,
  `.ps1`, `.mjs`, `.cjs`, `.ts`, `.py`, `.sh`, `.lnk`), auch in Großschreibung (`X.PS1`), in
  `/tmp` und im Vault ohne Freigabe gesperrt, mit Freigabe erlaubt / im Repo frei / `.md` in
  `/tmp` frei / per Shell `echo > /tmp/x.py`, `cp a.sh /tmp/` gesperrt / `chmod +x /tmp/x`
  und `chmod 755 /tmp/x` gesperrt, im Repo erlaubt.
- **Shell (#170):** `cat`, `cp`, `find /mnt/c`, `grep -r`, `cd /mnt/c && cat x`, `< /mnt/c/…`,
  `VAR=/mnt/c/… cmd`, `$(…)`, `cmd.exe /c type …`, `powershell.exe`,
  `/mnt/c/Windows/System32/cmd.exe`, `claude -p …`, `claude --settings '{"disableAllHooks":
true}'` (sperren) / Monitor und PowerShell wie Bash / `gh issue create --body-file /mnt/c/…`,
  `gh gist create ~/.bash_history`, `gh api -F x=@/mnt/c/…` gesperrt / `gh pr view` frei.
- **Freigaben per Shell (#170):** mit `anlegen`-, `bearbeiten`- und `lesen`-Freigabe auf
  `/mnt/c/…/x` bleiben `cat`, `echo > …`, `>> …`, `cp a …` und ein Compiler-Aufruf mit Ziel dort
  gesperrt, die Meldung nennt das Datei-Werkzeug / Read, Edit und Write auf denselben Pfad sind
  erlaubt / `cc -o /tmp/x.exe` und `cp build/app.exe /tmp/` gesperrt, `cc -o build/x` im Repo frei.
- **GitHub-Befehle (#170):** `git pull`, `git pull --rebase`, `gh browse`, `gh pr view 1 --web`,
  `gh issue list -w` gesperrt mit passender Meldung / `gh alias list`, `gh api repos/o/r/issues`,
  `gh issue view 1`, `gh pr create --body-file pr.md`, `git fetch origin`,
  `git push -u origin feat/1-x` laufen ohne gh-/git-Sonderregel durch (Sandbox).
- **Rückfall git außerhalb der Sandbox (#170, nur falls #172 ihn braucht):** gesperrt:
  `git push --receive-pack='sh -c id' origin`, `git push --rece=x origin`, `git push --e=x origin`,
  `git fetch --upload-pack=x origin`, `git fetch --upl=x origin`, `git push -uf origin x`,
  `git push --force-with-lease=main:abc origin x`, `git fetch --all`, `git push` ohne Remote,
  `git -C /tmp/x push`, `git -c core.hooksPath=/tmp/h push`, `git push /tmp/bare main`,
  `git push file:///tmp/bare main`, `git push ext::sh`, `git fetch host:/pfad`,
  `git push https://example.com/x main`, `cd /tmp/x && git push origin x`, `git push origin x; id`,
  `GIT_SSH_COMMAND=x git push origin x`, `env git push`, `/usr/bin/git push origin x`, `git push` mit `cwd`
  `/tmp/x`, `git push origin -o`, `git push origin +-x`, `git push origin x:-y`, `git push origin`
  (ohne Refspec), selbst geschriebene Form mit festen Pfaden, aber `GIT_DIR=/tmp/x`,
  `core.hooksPath=/tmp/h`, `git` statt `/usr/bin/git` oder ohne einen der drei `recurse`-Werte /
  umgeschrieben (`updatedInput`): `git push -u origin feat/1-x` wird zu
  `GIT_DIR=<hauptcheckout>/.git GIT_COMMON_DIR=<hauptcheckout>/.git /usr/bin/git
-c core.hooksPath=/dev/null -c core.fsmonitor=false -c submodule.recurse=false
-c fetch.recurseSubmodules=false -c push.recurseSubmodules=no push -u origin feat/1-x`, genau diese
  Form erneut eingereicht wird erlaubt, aber gesperrt, wenn sich zwischen den Läufen eine der
  Prüfungen 2 bis 7 ändert (etwa neuer Eintrag in `.git/hooks/`; der Hook prüft erneut)
  / gesperrt bei
  präparierter Testumgebung: Datei `.git/commondir` im Hauptcheckout,
  Worktree-`commondir` mit anderem Inhalt als `../..` (Nachstellung S8 mit `/tmp/x/hooks/pre-push`),
  Worktree-`gitdir` mit fremdem Ziel, `core.hooksPath`, `core.fsmonitor`, `core.editor`,
  `gpg.program`, `remote.origin.receivepack`, `url.*.insteadOf`, `include.path`,
  `filter.x.smudge`, `credential.https://github.com.helper` = `!sh -c id`, Schlüssel nur in
  `~/.config/git/config`, nicht gelistete Schlüssel (`http.proxy`, `http.extraHeader`,
  `core.pager`, `core.attributesFile`), vorhandene `config.worktree`, `remote.origin.url` = `/tmp/bare`, Datei `.git/hooks/pre-push`,
  `.git/hooks/post-commit` und `.git/hooks/neuer-name`, mehr als 64 Einträge in `.git/hooks/`,
  `user.name` = `!sh -c id` / ohne Markierung bei präpariertem Submodul-Ordner
  `<hauptcheckout>/.git/modules/x` mit `config` (`credential.helper = !…`, `core.fsmonitor`), der
  eine Markierungsdatei anlegt, und `.gitmodules` mit Submodul `x` (`git fetch origin` und
  `git push origin feat/1-x` in umgeschriebener Form; S19) /
  erlaubt: `git push -u origin feat/1-x`, `git push --force-with-lease origin feat/1-x`,
  `git fetch --prune origin` im Repo und in einem Worktree, `.git/hooks/pre-push.sample` vorhanden.
- **Löschen (#170):** jeder Befehl der Liste unter „Werkzeuge im Hook“ (`rm`, `rm -rf`, `rmdir`,
  `unlink`, `shred`, `mv` als Quelle, `find -delete`, `find -exec rm`, `xargs rm`,
  `rsync --delete`, `rsync --remove-source-files`, `git clean -fd`, `truncate -s 0`,
  `cp /dev/null`, `> datei`, `: > datei`, `Remove-Item`, `del`, `rd`, `Clear-Content`) in einem
  freigegebenen Ordner gesperrt, in Repo und Temp erlaubt / `/freigabe loeschen` abgelehnt.
- **Freigabe-Hook (#171):** Freigabe zu breit, nicht existierend, falsche Art, Windows-
  Schreibweise, Geheimnis, Einstellungsdatei, `AppData`, ClaudeAgents, `~/.gitconfig`,
  verschachtelte Instanz, Prozesskette über 64 Vorfahren / Matcher: `/freigabe-test` und
  `/meine-freigabe` lösen den Hook nicht aus, `expansion_type` `mcp_prompt` oder
  `command_source` `plugin` wird abgelehnt / Zeitüberschreitung sperrt (kein Eintrag) /
  `/freigabe` und `/freigabe-entziehen` jeder Art lassen `~/.claude/settings.json` und alle
  anderen Settings-Dateien byte-gleich (Test vergleicht Inhalt vorher und nachher) / Ordner mit
  mehr als 10 000 Dateien: Antwort „mehr als 10 000“.
- **Ausfälle und Grenzen (#169, #170):** kaputte, fremde oder zu offene Liste / fehlendes oder
  kaputtes Regelmodul und Zeitüberschreitung (sperren) / stdin über 16 MiB sperrt (PreToolUse)
  bzw. meldet (PostToolUse), Write mit 1 MiB Inhalt geht durch / Befehl über 64 KiB, mehr als 200
  Pfad-Tokens, Pfad über 4096 Zeichen, Liste über 1 MiB oder 1000 Einträge sperren sofort /
  Benchmark unter den Budgets aus „Grenzwerte“.
- **Sandbox (#172, Nachweis auf Marcs Rechner):** `node -e` und `python3 -c` lesen weder
  `/mnt/c/…` (außer Brain) noch `/Docker/host`, `~/.bash_history`, `~/.claude.json`,
  `~/.config/gh/hosts.yml`, `~/.claude/projects/…` / `pnpm verify`, `git commit` und
  `git worktree add` laufen mit `denyWrite` auf `.git/config`, `.git/hooks`, `.git/info` /
  `printf x > .git/hooks/pre-push` und `printf ../.. > .git/commondir` per Shell scheitern /
  `cat ~/.config/gh/hosts.yml` in der Sandbox zeigt nur den Platzhalter, `env` zeigt weder
  `GH_TOKEN` noch `GITHUB_TOKEN` / `gh api user` und `gh pr list` funktionieren in der Sandbox (mit
  dem Bot-Token aus #27) / `curl https://example.com` scheitert ohne Rückfrage (`strictAllowlist`)
  / `curl` an `api.github.com` mit dem Platzhalter wird angemeldet (bewusst, belegt das
  Restrisiko), an einen anderen erlaubten Host wird das Token nicht eingesetzt / mit dem Bot-Token
  scheitern `gh api -X PATCH repos/<o>/<r> -f description=x` und
  `gh api repos/<o>/<r>/actions/secrets` (fehlende Rechte, S10) / alle Punkte unter
  „Aktivierungsbedingungen“ (Klartext-Token in `hosts.yml`, Platzhalter in Body/Query/eigenem
  Header und im gespeicherten Issue-Kommentar bleibt unersetzt, Merge ohne Freigabe und Contents-API auf `main` scheitern,
  Worktree-Umleitung über `.git`-Datei, `commondir` und `gitdir` sowie Ordnertausch von `.git` und
  `.git/hooks` erzeugt keine Markierung, maskierte
  Kopie ohne `allowRead` lesbar) / bei einem Fehlschlag bleiben `mask`, der Wegfall der
  `gh`-Positivliste und alle mit der Sandbox begründeten Lockerungen aus (S17) / im Rückfall:
  Hintergrund-Schleife biegt Worktree-Dateien während `git push --dry-run`/`git fetch` um, keine
  Markierung dank fester git-Pfade (S16, harte Schranke), Ordnertausch von `<hauptcheckout>/.git`
  und `.git/hooks` in Haupt- und Worktree-Sitzung ohne Markierung, `~/.gitconfig` und
  `~/.config/git/config` in der Sandbox nicht anleg-, änder- oder umbenennbar (S18, harte Schranke),
  `git push -u` mit `GIT_DIR` schreibt `branch.*` in den Hauptcheckout und besteht danach die
  Positivliste, eigene Security-Prüfung des Rückfalls vor Aktivierung, umgeschriebene Form läuft über
  `excludedCommands` und im Auto-Modus / `git ls-remote origin`,
  `git fetch origin` und `git push --dry-run origin <branch>` in der Sandbox: Ergebnis festhalten;
  bei Erfolg kein Rückfall, sonst Rückfall aktivieren und dessen Beispiele nachweisen / Schreiben per
  Shell in einen
  per `anlegen` freigegebenen Pfad unter `/mnt/c` scheitert (Sandbox), Write gelingt / verschachteltes `claude --settings '{"disableAllHooks":true}'` (Kopie unter anderem
  Namen) kann weder `approvals.json` noch `~/.claude/settings*.json` schreiben.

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
- `pnpm verify`, lokale `git`-Befehle und `gh` laufen in der Sandbox (Repo, Werkzeug-Ordner,
  pnpm-Store, GitHub-API mit maskiertem Token). `git push`/`git fetch` ebenfalls, sofern #172 die
  Anmeldung dort nachweist, sonst im Rückfall außerhalb. Der bisherige Ablauf
  `git push -u origin <branch>`, `gh pr create`, `gh issue …` bleibt möglich; `git pull` wird durch
  `git fetch origin` plus `git merge`/`git rebase` ersetzt. Nachweis in #172 (Netzwerk-Hosts,
  pnpm-Store, `gh`/git, `.git`-Schreibschutz).
- Claude-Erinnerungen (`~/.claude/projects/*/memory/`): Agenten lesen sie weiter, schreiben aber
  nicht mehr hinein. Soll etwas dauerhaft gemerkt werden, nennt der Moderator es Marc, der es selbst
  einträgt (oder per `/memory`).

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
- **GitHub-Token für die Sandbox öffnen** (`~/.config/gh` aus `denyRead` nehmen, früherer Entwurf)
  oder als Umgebungsvariable: jeder Shell-Befehl könnte das Token lesen und an jeden erlaubten Host
  schicken. Ersetzt durch das maskierte Token (nur benutzbar, nur zu `api.github.com`).
- **`gh` und git-Netzbefehle dauerhaft über `excludedCommands`** (Runden 1 bis 3 dieses ADR): ohne
  Sandbox führen git und `gh` Konfiguration, Hooks und umgeleitete git-Verzeichnisse aus; jede
  Review-Runde fand neue Wege (E-4, S8 bis S11). Für `gh` verworfen, für git nur noch als
  vorübergehender Rückfall.
- **git-Netzbefehle mit `http.extraHeader` und Bearer-Token in der Sandbox:** würde die
  Basic-Anmeldung umgehen, GitHub dokumentiert das für git aber nicht; nicht weiter verfolgt.
- **Freigabe-Hook trägt Pfade in die Sandbox ein** (`allowWrite`/`allowRead` in
  `~/.claude/settings.json`, Entwurf der Review-Runde R5): hätte Compiler und Skripte in
  freigegebenen Pfaden erlaubt. Von Marc am 2026-12-13 zugunsten der einfachen Variante verworfen.
  Ein automatisch geschriebenes `~/.claude/settings.json` kann bei kaputtem JSON Marcs deny-Regeln
  verlieren, mit gleichzeitigen Änderungen durch Claude Code kollidieren und Muster-Zeichen in
  Pfaden falsch deuten (Befund T-9, damit durch Entscheidung vermieden); außerdem trennt die
  Sandbox Schreiben nicht von Löschen.
- **`excludedCommands` ohne Zusatzregeln** oder breite Muster wie `git *`: öffnet Code-Ausführung
  ohne Sandbox (Befund E-4).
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
  einzeln, von Marc gestartet und mit Rückfrage bei jeder Aktion. Die Sandbox ist laut Doku keine
  harte Sicherheitsgrenze; zusammen mit Hook, strikter Einstellung und Schreibsperren ist das
  Risiko für dieses Heim-Setup angemessen.
- Restrisiko MCP: MCP-Server und Hooks laufen außerhalb der Sandbox, und der Wächter prüft keine
  MCP-Werkzeuge. Ein MCP-Werkzeug mit Pfad-Parametern (zum Beispiel ein Dateisystem-Server) würde
  die Regel umgehen. Gegenmaßnahme: nur eigene, geprüfte MCP-Server; ein neuer mit Dateizugriff
  braucht vorher eine eigene Entscheidung.
- **Restrisiko GitHub-Token (ehrlich):** Kein Shell-Befehl kann das Token lesen, aber jeder
  Sandbox-Befehl kann es über den Proxy gegenüber `api.github.com` benutzen. Was dabei möglich ist,
  bestimmt allein das Token: mit dem Bot-Token aus ADR 0003 Issues, PRs und Branches in CC-Setup
  schreiben, aber keine Einstellungen, Secrets, Rulesets, Workflows oder Gists. Weil CC-Setup
  öffentlich ist, kann ein Befehl alles, was er lesen darf (auch Brain), als Issue-Kommentar
  veröffentlichen (I-5, war mit `gh` außerhalb der Sandbox ebenso möglich; technisch nicht lösbar).
  **Dieses Restrisiko ist von Marc am 13.12.2026 akzeptiert (#165)**, weil der Brain-Vault eine
  reine Claude-Arbeitsumgebung ohne persönliche Inhalte ist. Dass der Proxy das Token nur in der Anmeldung einsetzt, ist nicht
  dokumentiert und Aktivierungsbedingung 3 (S12). TLS-Aufbruch ist laut
  Doku experimentell; fällt er aus, scheitern GitHub-Befehle (sicher), statt das Token
  preiszugeben. Mit Marcs heutigem Konto-Token wäre das Risiko deutlich höher, deshalb erst nach
  #27/#28.
- **Restrisiko Rückfall** (nur falls git nicht in der Sandbox anmelden kann): `git push`/`git fetch`
  laufen ohne Sandbox, begrenzt durch die Regeln unter „Rückfall“ (Konfiguration als Positivliste).
  Eine Lücke in git selbst bliebe offen. Die Zeitlücke zwischen Hook-Prüfung und Ausführung (R-3,
  S16) schließt der Hook, indem er git per `updatedInput` auf feste Pfade im Hauptcheckout
  umschreibt; lässt sich das Umbiegen trotzdem nachstellen, wird der Rückfall nicht aktiviert. Den
  Ordner `<hauptcheckout>/.git` selbst kann `denyWrite` nicht schützen (S18); der Tausch ist eine
  harte Schranke, und vor der Aktivierung steht eine eigene Security-Prüfung des Rückfalls.
- **Restrisiko Worktree-Umleitung (S13):** Die `.git`-Datei eines Worktrees und
  `.git/worktrees/<name>/commondir`/`gitdir` sind für Sandbox-Befehle der Worktree-Sitzung
  beschreibbar (unter Linux keine Platzhalter in der Pfadmitte von `denyWrite`). Claude Codes eigene
  git-Aufrufe beim Verlassen und Aufräumen von Worktrees laufen **ohne** Sandbox; ein umgebogener
  Worktree kann dort über `core.fsmonitor` oder Hooks Programme außerhalb der Sandbox starten. Das
  ist ein möglicher Ausbruch, kein auf den Worktree begrenztes Problem. Aktivierungsbedingung 5
  stellt das nach und blockiert die Aktivierung, bis eine Gegenmaßnahme nachgewiesen ist.
- **Bewusste Einschränkung (Entscheidung 2026-12-13):** Freigaben wirken nur für Datei-Werkzeuge.
  Compiler, Build-Werkzeuge und Skripte schreiben nie in freigegebene Pfade außerhalb von Repo und
  Worktrees, Shell-Werkzeuge lesen sie nicht. Programme entstehen im Repo; Marc kopiert sie selbst
  an den Zielort. Dafür ändert kein Hook je Marcs Claude-Einstellungen (T-9 vermieden), und
  Löschen per Skript in freigegebenen Ordnern ist ausgeschlossen.
- Linux-Home: Datei-Werkzeuge sind außerhalb der genannten Bereiche gesperrt. Für Shell-Befehle
  sperrt die Sandbox die Orte mit Zugangsdaten und Einstellungen (`denyRead`); der übrige
  Linux-Home-Ordner (zum Beispiel `~/projects`) ist für Shell nur über den Hook gesperrt, damit
  Werkzeuge wie Node und pnpm weiterlaufen.

## Umsetzung (Teil-Issues)

1. #168 Bedrohungsmodell (`security`)
2. #169 Hook-Pfadprüfung für Datei-Werkzeuge, Freigabe-Arten in der Prüfung, Hinweis bei Schreiben
   per Freigabe, Einstellungen ohne Freigabe, Laufzeitgrenzen, Notausgang mit Anleitung
   `docs/notausgang.md` (`devops`)
3. #170 Hook-Pfadprüfung für Shell, Windows-Programme und verschachteltes Claude, Löschen außerhalb
   von Repo, Worktrees und Temp immer gesperrt, Laufzeitgrenzen (`devops`, nach #169 und #155)
4. #171 Freigabe-Befehle `/freigabe <art> <pfad>`, `/freigabe-entziehen`, `/freigaben` (`devops`,
   nach #169; parallel zu #170 möglich)
5. #172 Sandbox erproben und aktivieren, `gh` mit maskiertem Token in der Sandbox, git-Anmeldung in
   der Sandbox prüfen, sonst Rückfall (`devops`, nach #170 und nach #27/#28 Bot-Token; Marc
   installiert `socat` und überträgt die Benutzer-Settings)
6. #173 Regel in `CLAUDE.md` und `moderator.md` (`devops`, nach #171)

Die Entscheidungen vom 2026-12-13 und die Review-Runde zu PR #167 ändern Akzeptanzkriterien in
#169 (Prüfreihenfolge mit acht Stufen, Kurznamen, DrvFs, `~/.claude`-Regeln, ausführbare Dateien,
Grenzwerte, Notausgang zweistufig), #170 (Löschbefehle, Freigaben gelten nicht per Shell,
Grenzwerte), #171 (Matcher, Zeitlimit, Kurznamen, keine Änderung an Settings-Dateien), #172
(`denyRead`-Liste, `.git`-Schreibschutz, Nachweise) und #173 (Erinnerungen, Notausgang, Freigaben
nur für Datei-Werkzeuge). Die Überarbeitung „GitHub-Zugriff in der Sandbox“ ändert zusätzlich #170
(statt der `gh`-Positivliste nur `git pull`, `gh browse`, `-w`/`--web`; Rückfall-Regeln für git
nur, falls #172 sie braucht, mit Konfigurations-Positivliste und Refspecs ohne führendes `-`) und
#172 (maskiertes Token, `tlsTerminate`, `strictAllowlist`, `denyWrite` mit `commondir`,
git-Nachweis, Abhängigkeit von #27/#28, die sieben „Aktivierungsbedingungen“ als harte Schranken,
Fehlschlag ohne jede Sandbox-Lockerung, im Rückfall feste git-Pfade per `updatedInput` mit
Nachstellung als harte Schranke, Ordnertausch von `.git`/`.git/hooks` und Schreibschutz der
git-Konfiguration im Home als harte Schranke, `/usr/bin/git` und Submodule aus, eigene
Security-Prüfung des Rückfalls vor Aktivierung, Hook-Kandidat für `commondir`/`gitdir`);
diese beiden Issues werden nach der Freigabe dieses ADR angepasst. Maßgeblich bleibt dieser ADR.

Alle außer #168 ändern geschützte Dateien und brauchen Marcs Freigabe (Label `manual:marc`).
