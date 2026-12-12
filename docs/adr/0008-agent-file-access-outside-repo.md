# 0008 – Dateizugriff der Agenten außerhalb von Repo und Vault

- Status: vorgeschlagen (2026-12-12)
- Datum: 2026-12-12
- Issue: #165 (Zusammenspiel mit #155 Shell-Schreibzugriffe, #153/#154 Auto-Modus, #158 Lobby-Hook)
- Geprüft gegen: Claude Code 2.1.346 (installiert), Doku code.claude.com (Stand 2026-12-12),
  Microsoft-Doku zu `wsl.conf`

## Kurzfassung (für Marc)

- **Zwei Schichten:** (1) Der vorhandene Wächter-Hook prüft künftig bei _jedem_ Dateizugriff
  (Lesen, Suchen, Schreiben, Shell-Befehl), ob der Pfad in einem freien Bereich liegt. Wenn nicht,
  bekommt der Agent die Meldung „braucht Marcs ausdrückliche Freigabe per Text“, es erscheint keine
  Klick-Abfrage. (2) Die eingebaute Sandbox von Claude Code sperrt Shell-Befehlen zusätzlich auf
  Betriebssystem-Ebene das Lesen von `C:` (`/mnt`), ausgenommen dein Brain-Ordner. Damit greifen
  auch Umwege wie kleine Node- oder Python-Skripte nicht.
- **Frei bleiben:** Repo mit Worktrees, Brain, Temp/Scratchpad, Werkzeug-Ordner (Node, pnpm,
  Caches) und der Claude-Ordner `~/.claude`.
- **Freigabe:** Der Moderator fragt dich per Text („Darf ich `…` lesen? Wofür?“). Du antwortest mit
  dem getippten Befehl `/freigabe <pfad>`. Nur dieser von dir getippte Befehl trägt den Pfad in die
  Freigabe-Liste ein. Agenten können ihn nicht auslösen, und die Liste selbst ist für Agenten
  schreibgeschützt. Zurücknehmen mit `/freigabe-entziehen <pfad>`, Überblick mit `/freigaben`.
- **Von Agenten angelegte Dateien** außerhalb der freien Bereiche sind erlaubt (nur mit dem
  Schreib-Werkzeug, nicht per Shell). Der Hook trägt sie in eine zweite Liste ein. Du siehst sofort
  einen Hinweis im Chat, und der Moderator nennt sie in seinem Abschlussbericht. Ausnahme zu deiner
  Sicherheit: Autostart-Ordner, Programm-Ordner und ausführbare Dateien (`.exe`, `.cmd`, `.ps1`,
  `.lnk` …) dürfen Agenten auch neu nicht anlegen.
- **Deine Abläufe bleiben unverändert:** Desktop-Verknüpfungen, Starts per `cmd.exe`/WSL und die
  n8n-Skripte startest du selbst, außerhalb von Claude Code. Die Regeln gelten nur für Agenten.
- **Für dich zu tun (einmalig):** `sudo apt-get install socat` in WSL (für die Sandbox) und die
  geschützten PRs freigeben.

## Kontext

- Claude Code läuft in WSL2 (Ubuntu). DrvFs mountet ganz `C:` unter `/mnt/c`; der Vault liegt unter
  `/mnt/c/Users/schlu/Desktop/Brain`, also mitten im Desktop.
- Heute können Agenten im Auto-Modus (#154) alles lesen, was Marcs Linux-Benutzer lesen kann. Die
  vorhandenen deny-Regeln decken nur Geheimnisse ab (`.env`, Schlüssel, n8n, Credentials).
- Der guard-Hook (`.claude/hooks/guard.mjs`, Regeln in `guard-rules.mjs`) läuft heute nur für
  `Bash|Edit|Write|MultiEdit|NotebookEdit` und prüft keine Pfade außerhalb des Repos.
- Marcs Vorgabe (#165): frei sind Repo, Vault und technisch Nötiges; Anlegen außerhalb ist erlaubt
  mit Benachrichtigung; Lesen fremder Dateien nur nach ausdrücklicher Freigabe **per Text**, keine
  Klick-Abfrage; Freigabe gilt pro Datei oder Ordner bis zum Widerruf.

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
- `Read`-deny wirkt „best effort“ auf Grep/Glob; in Bash nur bei erkannten Befehlen (`cat`, `head`,
  Umleitungen), nicht bei `grep -r` oder Skripten.
- Freigaben per deny-Regel hießen: Agenten müssten Settings-Dateien ändern. Ungeeignet.

### B) Pfadprüfung im guard-Hook (PreToolUse) für Read, Grep, Glob, Edit, Write, Bash

- Ein Hook-`deny` gilt in jedem Modus (auch Auto) und hat Vorrang vor allow-Regeln; der Grund
  (`permissionDecisionReason`) geht als Text an den Agenten, ohne Klick-Abfrage.
- Hooks laufen auch in Subagenten (`agent_type` im Input) und außerhalb der Sandbox, dürfen also
  die Listen außerhalb des Repos lesen und schreiben.
- Volle Kontrolle über Logik: Standardsperre mit erlaubten Präfixen (robust gegen Groß-/
  Kleinschreibung, 8.3-Kurznamen, Symlinks), Freigabe-Liste, Liste selbst angelegter Dateien,
  Meldungstext.
- Grenze: Bash-Befehle lassen sich nur heuristisch prüfen (Variablen, `node -e`, `python -c`,
  `grep -r .`). Für Shell reicht der Hook allein daher nicht.

### C) Claude-Code-Sandbox (bubblewrap) mit Dateisystem-Regeln für Bash

- Läuft auf WSL2. Braucht `bubblewrap` (vorhanden: `/usr/bin/bwrap`) und `socat` (fehlt derzeit).
- `sandbox.filesystem.denyRead` sperrt Pfade auf Betriebssystem-Ebene, `allowRead` öffnet darin
  wieder (Präfixe: `/` absolut, `~/` Home, `./` relativ). Einträge werden über alle Settings-Dateien
  zusammengeführt.
- Gilt für Bash, PowerShell- und Monitor-Werkzeug, für alle Kindprozesse und für Subagenten. Gilt
  **nicht** für Read/Edit/Write (die regeln Permission-Regeln bzw. Hooks) und nicht für Hooks und
  MCP-Server.
- Doku-Warnung: „Bash sandboxing isn't a security boundary“, vor allem wegen des Wiederholens
  außerhalb der Sandbox. `allowUnsandboxedCommands: false` schaltet das ab (strikter Modus),
  `failIfUnavailable: true` verhindert stilles Weiterlaufen ohne Sandbox.
- Standard: Sandbox-Befehle schreiben nur im Arbeitsordner, Temp und `additionalDirectories`.
  Schreiben per Shell außerhalb ist damit ohnehin gesperrt.
- Netzwerk läuft über einen Proxy; im Auto-Modus entscheidet der Klassifizierer über neue Hosts.
  Muss mit `pnpm install`, `gh`, `git push` erprobt werden.
- `permissions.blockReadsOutsideWorkingDirectories` (eingebaut, ab 2.1.257) wurde ebenfalls
  geprüft: Es sperrt Read/Grep/Glob außerhalb der Arbeitsordner und unter Sandbox auch `$HOME`,
  `/mnt`, `/home` u. a. Aber: „No allow rule lets Claude's file tools through either block“, ein
  Hook kann es also nicht für einzelne freigegebene Dateien oder selbst angelegte Dateien öffnen;
  Freigaben gingen nur ordnerweise über `/add-dir`. Ohne Sandbox erzeugt es für Shell-Befehle
  Klick-Abfragen, und mit Sandbox sperrt es Werkzeug-Ordner wie `~/.nvm` (Node). Verworfen.

### D) WSL-Automount in `/etc/wsl.conf` einschränken

- `[automount] enabled=false` mountet keine Laufwerke mehr; einzelne Ordner ließen sich per
  `/etc/fstab` einhängen. `[interop] enabled=false` verhindert das Starten von Windows-Programmen.
- Folgen: Brain liegt auf `C:` (müsste per fstab eingehängt werden), `cmd.exe`/`powershell.exe`
  und `wslpath`-Pfade unter `/mnt/c` fehlen, das Einrichten der Desktop-Verknüpfungen
  (`scripts/install-dashboard-shortcuts.*`) und Marcs eigene WSL-Nutzung wären betroffen. Wirkt
  für Marc selbst (Nicht-Ziel), braucht `sudo` und `wsl --shutdown`. Verworfen.

## Entscheidung

**B + C:** Der guard-Hook ist die zentrale, testbare Regel für alle Werkzeuge und liefert Meldung,
Freigabe-Logik und Benachrichtigung. Die Sandbox ist das Auffangnetz auf Betriebssystem-Ebene für
Shell-Befehle. deny-Regeln bleiben nur für Geheimnisse und für den Schreibschutz der Listen;
`wsl.conf` bleibt unverändert.

### Bereiche

Pfade werden vor jeder Prüfung normalisiert: `\` → `/`, `C:\…`/`C:/…` → `/mnt/c/…`, `~` →
`$HOME`, relativ → gegen `cwd` aufgelöst, `..` entfernt (`path.resolve`). Existiert der Pfad, wird
zusätzlich `realpath` geprüft; gesperrt ist, wenn **einer** der beiden Pfade gesperrt ist. Unter
`/mnt/<laufwerk>/` wird case-insensitiv verglichen. UNC-Pfade (`\\server\…`, `\\wsl$\…`,
`\\wsl.localhost\…`, `\\?\…`) sind immer gesperrt.

| Bereich                                                                      | Pfade                                                                                                                    | Lesen                        | Schreiben                                                                   |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------- | --------------------------------------------------------------------------- |
| Repo                                                                         | Hauptcheckout (aus `git rev-parse --git-common-dir`) und `CLAUDE_PROJECT_DIR`, inkl. `.claude/worktrees/*`               | frei                         | frei (bestehende Regeln für geschützte Dateien)                             |
| Vault und Zusatzordner                                                       | `permissions.additionalDirectories` aus `~/.claude/settings.json` (heute nur Brain), nur lesend ausgewertet              | frei                         | frei                                                                        |
| Temp                                                                         | `/tmp`, `$TMPDIR`, Scratchpad `/tmp/claude-<uid>/…`                                                                      | frei                         | frei                                                                        |
| Werkzeuge                                                                    | `~/.nvm`, `~/.cache`, `~/.npm`, `~/.local/share/pnpm`, `~/.local/state/pnpm`, `~/.config/cc-setup` (ohne `file-access/`) | frei                         | gesperrt                                                                    |
| Claude                                                                       | `~/.claude/**` (Credentials bleiben per deny gesperrt)                                                                   | frei                         | nur `~/.claude/projects/**`, `~/.claude/plans/**`                           |
| System                                                                       | alles außerhalb von `$HOME`, `/home`, `/root`, `/mnt`, `/media`, `/run/media`, `/srv`                                    | frei                         | gesperrt                                                                    |
| Freigegeben                                                                  | Einträge in `approvals.json` (Datei oder Ordner, Ordner rekursiv)                                                        | frei                         | gesperrt (Freigabe gilt nur fürs Lesen)                                     |
| Von Agenten angelegt                                                         | Einträge in `agent-created.json`                                                                                         | frei                         | frei                                                                        |
| Rest unter `$HOME`, `/home`, `/root`, `/mnt`, `/media`, `/run/media`, `/srv` | alles andere                                                                                                             | gesperrt (Freigabe per Text) | Neuanlegen mit Write erlaubt + Hinweis; Ändern bestehender Dateien gesperrt |

Immer gesperrt zum Schreiben, auch neu und auch mit Freigabe (Schutz vor dauerhaft eingeschleustem
Code): Windows-Autostart (`…/AppData/Roaming/Microsoft/Windows/Start Menu/**`,
`/mnt/c/ProgramData/Microsoft/Windows/Start Menu/**`), `~/.config/autostart/**`,
`~/.config/systemd/**`, `~/.local/bin/**`, `~/bin/**`, Shell-Startdateien (`~/.bashrc`,
`~/.profile`, `~/.bash_profile`, `~/.zshrc`), `~/.claude/settings*.json`,
`~/.claude/{commands,agents,skills,hooks}/**`, `~/.config/cc-setup/file-access/**`, und außerhalb
der freien Bereiche Dateien mit Endung `.exe`, `.com`, `.bat`, `.cmd`, `.ps1`, `.psm1`, `.vbs`, `.js` (Windows
Script Host), `.lnk`, `.scr`, `.msi`, `.reg`, `.sh`.

### Werkzeuge im Hook

- **Read, NotebookRead:** `file_path`. **Grep:** `path` (Standard `cwd`) und ein absolutes `glob`.
  **Glob:** `path` und `pattern`, falls absolut.
- **Edit, MultiEdit, NotebookEdit:** wie Schreiben auf bestehende Datei.
- **Write:** existiert die Datei, gilt „Ändern“; sonst „Neuanlegen“ (erlaubt außerhalb der Bereiche,
  außer den immer gesperrten Orten). Neuanlegen wird nach Erfolg protokolliert (PostToolUse).
- **Bash (best effort, Auffangnetz ist die Sandbox):** Pfad-Tokens erkennen (absolut, `~`, `./`,
  `../`, `C:\`, `C:/`, UNC, Umleitungsziele `>`/`<`, `VAR=/pfad`), `cd` innerhalb des Befehls
  nachverfolgen, jedes Token wie „Lesen“ prüfen. Zugriffe außerhalb der Bereiche per Shell bleiben
  gesperrt, auch auf freigegebene Pfade (die liest ein Agent mit dem Read-Werkzeug); Dateien
  außerhalb legt ein Agent nur mit dem Write-Werkzeug an. Windows-Programme (`*.exe`, `cmd`, `powershell`, `pwsh`, `wsl`,
  `explorer`, `wslview`, `rundll32`, `reg`, `schtasks`) sind für Agenten gesperrt: Sie lesen
  Windows-Pfade direkt und umgehen alle Linux-Regeln. Marc startet Windows-Programme selbst.
- Die Pfadlogik liegt in einem eigenen Modul (`.claude/hooks/file-access-rules.mjs`), damit sie
  unabhängig von #155 (`guard-rules.mjs`) getestet und gemerged werden kann. `guard.mjs` ruft
  beide Regelsätze auf; die erste Sperre gewinnt.
- Fehler im Hook oder unlesbare Listen: sperren (wie heute, „fail closed“), mit Hinweis auf die
  Ursache. Kaputte Listen werden nicht überschrieben.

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
(`sandbox.network.allowedDomains`) und nötige `allowWrite`-Ordner (pnpm-Store) legt der Erprobungs-
Schritt fest. Freigegebene Dateien liest ein Agent mit dem Read-Werkzeug; per Shell bleiben sie
gesperrt (bewusst einfach, keine automatische Übertragung der Freigaben in die Sandbox).

## Ablauf „Marc gibt per Text frei“

1. Ein Agent greift auf einen gesperrten Pfad zu. Der Hook antwortet mit `deny` und dem Text:
   `Zugriff auf <pfad> gesperrt: braucht Marcs ausdrückliche Freigabe per Text. Versuche keinen
anderen Weg. Melde dem Moderator Pfad und Zweck; Marc gibt mit /freigabe <pfad> frei.`
2. Subagenten melden das in ihrem Bericht; der Moderator fragt Marc per Text, mit genau einem
   konkreten Pfad und dem Zweck, und nennt den Befehl zum Abtippen. Keine Klick-Abfrage, kein
   `AskUserQuestion`.
3. Marc tippt selbst `/freigabe <pfad>` (Linux- oder Windows-Schreibweise).
4. Der Befehl `.claude/commands/freigabe.md` hat `disable-model-invocation: true`. Ein
   `UserPromptExpansion`-Hook (Matcher `freigabe`) prüft den Pfad und schreibt ihn in die Liste.
   Er lehnt ab: nicht existierende Pfade, zu breite Ziele (`/`, `/mnt`, `/mnt/<x>`,
   `/mnt/<x>/Users`, `/mnt/<x>/Users/<name>`, `/home`, `$HOME`), Pfade in den immer gesperrten oder
   per deny geschützten Orten. Ergebnis als `additionalContext` und `systemMessage`.
5. Widerruf: `/freigabe-entziehen <pfad>`; Übersicht: `/freigaben` (beide ebenso nur von Marc
   aufrufbar, gleicher Hook-Mechanismus).

**Warum sich kein Agent selbst freischalten kann:**

- `UserPromptExpansion` „runs when a user-typed command expands“. Ruft das Modell einen Befehl über
  das Skill-Werkzeug auf, feuert nur `PreToolUse`; mit `disable-model-invocation: true` ist das
  ohnehin unterbunden, ebenso der Start aus geplanten Aufgaben.
- Bewusst **nicht** `UserPromptSubmit`: Laut Doku feuert er auch bei Berichten von
  Hintergrund-Subagenten, bei Nachrichten anderer Sessions und bei geplanten Aufgaben. Ein Agent
  könnte dort Freigabe-Text unterbringen.
- Die Listen liegen außerhalb des Repos und sind für Agenten schreibgeschützt: Hook-Sperre für
  Write/Edit/Bash auf `~/.config/cc-setup/file-access/**`, zusätzliche deny-Regel
  `Edit(~/.config/cc-setup/file-access/**)` (nicht durch allow oder Hook aufhebbar), Sandbox
  erlaubt dort kein Schreiben.
- Die Regeln selbst (`.claude/`, `CLAUDE.md`) sind geschützt (guard `ask`, nach #155 auch per
  Shell, plus CODEOWNERS); Marcs `~/.claude/settings.json` und `~/.claude/commands|hooks/` stehen
  auf der Schreibsperrliste.
- Die geplante Agenten-Lobby (#152, #158) darf keine Prompts in Sessions einspeisen; ihr Hook
  bleibt rein lesend.

## „Von Agenten angelegt“ und Benachrichtigung

- Erfasst wird nur das Write-Werkzeug (Shell-Schreiben außerhalb ist durch Hook und Sandbox
  gesperrt). `PreToolUse` merkt sich „Pfad existiert nicht und liegt außerhalb der Bereiche“;
  `PostToolUse` (Matcher `Write`) trägt nach Erfolg in `agent-created.json` ein.
- Benachrichtigung: `PostToolUse` gibt `systemMessage` aus
  (`Hinweis für Marc: Agent <agent_type> hat <pfad> angelegt.`), die Marc sofort im Chat sieht.
  Der Moderator liest vor seinem Abschlussbericht die neuen Einträge der Session (Feld `sessionId`)
  und nennt sie Marc. `/freigaben` zeigt beide Listen.

## Gemeinsame Formate (Vorschlag)

Ort: `~/.config/cc-setup/file-access/` (Rechte `0700`, Dateien `0600`).

```ts
// approvals.json
interface ApprovalList {
  version: 1;
  entries: Array<{
    path: string; // normalisiert, absolut; unter /mnt/<x>/ klein geschrieben
    kind: 'file' | 'dir'; // 'dir' gilt rekursiv
    grantedAt: string; // ISO-8601
    grantedBy: 'marc-typed-command';
  }>;
}

// agent-created.json
interface AgentCreatedList {
  version: 1;
  entries: Array<{
    path: string; // normalisiert wie oben
    createdAt: string; // ISO-8601
    sessionId: string;
    agentType: string; // '' = Hauptsession
  }>;
}

// file-access-rules.mjs (reine Funktion, testbar)
type Access = 'read' | 'modify' | 'create';
function checkFileAccess(input: {
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
  home: string;
  repoRoots: string[];
  additionalDirs: string[];
  approvals: ApprovalList;
  created: AgentCreatedList;
}): null | { decision: 'deny'; reason: string } | { decision: null; recordCreate: string };
```

Schreiben der Listen: atomar (temporäre Datei + `rename`), JSON validieren, Größenlimit (z. B.
1000 Einträge, 4096 Zeichen pro Pfad).

## Randfälle (müssen Tests haben)

Erlaubt / gesperrt / freigegeben / selbst angelegt / Worktree-Pfad / Symlink im Repo nach `/mnt/c`
/ `..` aus dem Repo heraus / `/proc/self/root/mnt/c/…` / Groß-/Kleinschreibung `/mnt/C/USERS/…` /
8.3-Kurzname (`DOCUME~1`) / `C:\…` und `C:/…` / UNC und `\\wsl.localhost\…` / Grep ohne `path` mit
`cwd` außerhalb / Glob mit absolutem Muster / Bash: `cat`, `cp`, `find /mnt/c`, `grep -r`,
`cd /mnt/c && cat x`, Umleitung `< /mnt/c/…`, `VAR=/mnt/c/… cmd`, `cmd.exe /c type …`,
`powershell.exe`, `/mnt/c/Windows/System32/cmd.exe` / Write auf neue Datei außerhalb (erlaubt +
Eintrag) / Write auf bestehende fremde Datei (gesperrt) / Write in Autostart oder `.ps1` (gesperrt)
/ Subagent (`agent_type` gesetzt) / kaputte oder fehlende Listen / Freigabe zu breit, nicht
existierend, Windows-Schreibweise / Agent versucht, die Listen zu schreiben.

## Bestehende Abläufe

- Desktop-Verknüpfungen (#148/#162), `agent-dashboard.cmd`, `install-dashboard-shortcuts.*`:
  startet Marc unter Windows, außerhalb von Claude Code; nicht betroffen. Agenten testen diese
  Dateien weiter textuell (`scripts/dashboard.test.mjs`) im Repo.
- Starts per `cmd.exe`/WSL-Interop: für Marc unverändert (kein Eingriff in `wsl.conf`). Agenten
  starten keine Windows-Programme mehr (entspricht der bestehenden Arbeitsanweisung).
- n8n-Skripte (`scripts/n8n-*.sh`, `schaufenster-*.sh`): laufen bei Marc im Terminal. Von Agenten
  im Repo aufgerufene Teile bleiben möglich; Schreiben nach `~/.config/cc-setup` war für Agenten
  nie vorgesehen.
- `additionalDirectories` in `~/.claude/settings.json`: wird vom Hook als freier Bereich gelesen,
  bleibt Marcs Hoheit.
- `pnpm verify`, `git`, `gh`: laufen im Repo und in Werkzeug-Ordnern; unter Sandbox im
  Erprobungs-Schritt nachweisen (Netzwerk-Hosts, pnpm-Store).

## Alternativen (verworfen)

- **Nur deny-Regeln:** „`/mnt/c` außer Brain“ nicht ausdrückbar, case-sensitiv, keine Freigaben ohne
  Settings-Änderung durch Agenten.
- **`blockReadsOutsideWorkingDirectories`:** keine Einzeldatei-Freigaben, keine Ausnahme für selbst
  angelegte Dateien, Freigaben nur per `/add-dir`, Nebenwirkungen auf Werkzeug-Ordner.
- **Nur Hook ohne Sandbox:** Shell-Umwege (`node -e`, Variablen, `grep -r .`) nicht abzufangen.
- **Nur Sandbox ohne Hook:** deckt Read/Grep/Glob/Edit/Write nicht ab, keine verständliche Meldung,
  kein Freigabe-Ablauf.
- **`wsl.conf` (Automount/Interop aus):** trifft Marc selbst, bricht Brain, Interop und Einrichtung
  der Verknüpfungen.
- **Freigabe über `UserPromptSubmit` mit Schlüsselwort:** feuert auch bei Agenten-Berichten und
  Session-Nachrichten, also selbst auslösbar.

## Folgen

- Positiv: eine zentrale, getestete Regel; klare Textmeldung statt Klick-Abfrage; Freigaben
  nachvollziehbar in einer Datei; Shell-Umwege auf Betriebssystem-Ebene gesperrt.
- Kosten: mehr Hook-Logik (Tests Pflicht, Abdeckung ≥ 80 %); Sandbox braucht `socat` und eine
  Erprobung auf Marcs Rechner; die Bash-Prüfung bleibt heuristisch und kann gelegentlich harmlose
  Befehle sperren (dann Agent umformulieren lassen, nicht die Regel lockern).
- Restrisiken: Prompt-Injection kann Marc zu einer Freigabe überreden wollen (Gegenmaßnahme:
  Moderator nennt Zweck und genau einen Pfad, Hook lehnt breite Ziele ab). MCP-Server und Hooks
  laufen außerhalb der Sandbox (nur eigene, geprüfte). Die Sandbox ist laut Doku keine harte
  Sicherheitsgrenze; zusammen mit Hook, strikter Einstellung und Schreibsperren ist das Risiko für
  dieses Heim-Setup angemessen.
- Linux-Home außerhalb der genannten Bereiche ist für Datei-Werkzeuge gesperrt, für Shell-Befehle
  nur über den Hook (die Sandbox sperrt bewusst nur `/mnt`, damit Werkzeuge wie Node und pnpm
  weiterlaufen).

## Umsetzung (Teil-Issues)

1. #168 Bedrohungsmodell (`security`)
2. #169 Hook-Pfadprüfung für Datei-Werkzeuge, Liste „von Agenten angelegt“, Hinweis (`devops`)
3. #170 Hook-Pfadprüfung für Shell und Windows-Programme (`devops`, nach #169 und #155)
4. #171 Freigabe-Befehle `/freigabe`, `/freigabe-entziehen`, `/freigaben` (`devops`, nach #169;
   parallel zu #170 möglich)
5. #172 Sandbox erproben und aktivieren (`devops`, nach #170; Marc installiert `socat`)
6. #173 Regel in `CLAUDE.md` und `moderator.md` (`devops`, nach #171)

Alle außer #168 ändern geschützte Dateien und brauchen Marcs Freigabe (Label `manual:marc`).
