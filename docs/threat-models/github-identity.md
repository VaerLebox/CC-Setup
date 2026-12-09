# Bedrohungsmodell: GitHub-Identität (Bot-Konto, Organisationen, Admin-Ablauf)

- Stand: 2026-12-09
- Issue: #25 (Teil von #23 und #24)
- Grundlage: ADR `docs/adr/0003-github-identity-and-organization-structure.md` (Entscheidung E1:
  zwei Organisationen, Bot-Konto mit Fine-grained Token, Marc nur noch im Browser, Admin-Ablauf
  mit Wegwerf-Ordner) und ADR `docs/adr/0004-n8n-portfolio.md` (E2: WSL im Mirrored-Modus)
- Stand der Umsetzung: #26 ist gemergt (Ruleset-Bypass nur für `User` Marc, `ai-review` ohne
  „übersprungen = bestanden“, PR #35). Bis #28 arbeiten die Agenten noch mit Marcs Login.
- Methode: STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service,
  Elevation of Privilege)

## Kurzfassung (für Marc)

Heute können die Agenten alles, was du kannst, weil sie mit deinem GitHub-Login arbeiten. Nach
dem Umbau haben sie ein eigenes Konto (den Bot), das schreiben, aber nichts einstellen und nichts
am Schutz vorbei mergen kann. Die größten Risiken und was wir dagegen tun:

1. **Dein Login bleibt doch irgendwo liegen** (in WSL, im Windows-Passwortspeicher oder als
   noch gültige Anmeldung bei GitHub). Dann wäre der ganze Umbau wirkungslos. Dagegen: In Teil A
   von #27 meldest du dich in WSL ab, löschst die Windows-Einträge **und widerrufst die alten
   Anmeldungen zusätzlich im Browser** (neu, siehe unten). Danach prüft der devops-Agent, dass
   nur noch der Bot angemeldet ist.
2. **Ein Bot-Branch ändert eine Workflow-Datei** und kommt so an den Schlüssel für das
   KI-Review, bevor irgendjemand hinschaut. **Empfehlung: das Token-Recht „Workflows“
   weglassen.** Workflow-Änderungen sind selten; du überträgst sie dann selbst im Browser.
3. **Ein übernommener Agent startet Windows-Programme** (über die WSL-Brücke „Interop“) und
   greift auf deine Windows-Anmeldungen zu. Dagegen: keine GitHub-Zugangsdaten mehr auf Windows,
   und der Wächter der Agenten sperrt Windows-Kommandozeilen und Passwort-Programme. Die Brücke
   selbst bleibt an, weil sonst die Anmeldungen im Browser nicht mehr funktionieren.
4. **Dein Admin-Login für seltene Aufgaben** (Wegwerf-Ordner-Ablauf) ist gut abgesichert, solange
   du am Ende die Anmeldung im Browser widerrufst. Ein Token mit 1 Tag Laufzeit wäre nicht
   sicherer, aber umständlicher.

**Deine zwei Fragen, kurz beantwortet:**

- **Braucht es mit dem Mirrored-Modus eine Windows-Firewall-Einstellung?** Ja, eine einmalige:
  Eingehende Verbindungen aus dem Heimnetz nach WSL ausdrücklich sperren (ein Befehl in
  PowerShell als Administrator, steht in #27 Teil B). Microsoft dokumentiert den Standardwert
  nicht eindeutig; mit dem Befehl ist es sicher gesperrt. Die Verbindung zwischen Windows und
  WSL über `127.0.0.1` (Dashboard, n8n, Anmeldungen) funktioniert weiter. Details:
  [n8n-portfolio.md, Abschnitt „Mirrored-Modus“](n8n-portfolio.md#wsl-mirrored-modus-und-firewall).
- **Kann das Token-Recht „Workflows R/W“ weg?** Ja, und das wird empfohlen (siehe
  [Bewertung „Workflows R/W“](#bewertung-token-recht-workflows-rw)). Beim Erzeugen des Tokens in
  #27 Teil A also **kein** Häkchen bei Workflows.

## Systemüberblick und Vertrauensgrenzen

```text
 Windows (Marcs Benutzer)                    | WSL2 (Ubuntu, Benutzer marc)
                                             |
 Browser: Marc angemeldet bei GitHub         |   Claude-Code-Agenten (Bot-Identität)
   (Admin beider Orgs, Code-Owner)           |     gh  --> ~/.config/gh/hosts.yml (Bot-Token)
 Git Credential Manager (soll leer sein)     |     git --> credential.helper = gh
 cmd.exe / powershell.exe  <--(Interop)------+---- (Agent könnte Windows-Programme starten)
                                             |   Admin-Terminal (selten, Abschnitt 4a):
                                             |     GH_CONFIG_DIR=/tmp/tmp.XXXX (Marcs Login)
                                             |
 ------------------------------ Internet -----------------------------------------------
 GitHub Werkstatt-Org: CC-Setup (öffentlich), Ruleset, CODEOWNERS, Actions-Secret
   CLAUDE_CODE_OAUTH_TOKEN (nur im Job ai-review)
 GitHub Schaufenster-Org: n8n-automation-portfolio (Bot ist kein Mitglied)
```

Vertrauensgrenzen:

- **TB1 Agent ↔ GitHub:** Alles, was ein Agent auf GitHub tut, läuft über den Bot-Token.
- **TB2 PR-Branch ↔ GitHub Actions:** Code und Workflow-Dateien aus einem Branch laufen bei
  `pull_request` mit den Repo-Secrets, **bevor** ein Mensch oder das KI-Review zustimmt.
- **TB3 WSL ↔ Windows (Interop):** Ein Agent kann Windows-Programme als Marc starten.
- **TB4 Agenten ↔ Admin-Terminal:** Gleicher Linux-Benutzer; Trennung nur über den Wegwerf-Ordner
  und „kein Agent läuft“.
- **TB5 Öffentlichkeit ↔ Repo:** Jeder kann Issues und Fork-PRs anlegen; alles Gepushte ist
  sofort öffentlich.

## Werte

| Wert                                                   | Warum schützenswert                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Marcs GitHub-Konto (Owner beider Orgs, Code-Owner)     | Kann Rulesets abschalten, Repos löschen, Schaufenster ändern; Diebstahl = Verlust der gesamten Absicherung |
| Bot-Token (Fine-grained, CC-Setup, 90 Tage)            | Pushen, PRs anlegen, kommentieren; mit Auto-Merge kann Code nach grünen Prüfungen auf `main` landen        |
| Actions-Secret `CLAUDE_CODE_OAUTH_TOKEN`               | Zugang zu Marcs Claude-Abo; ein Abfluss in öffentliche Logs oder Kommentare wäre sofort für jeden nutzbar  |
| Integrität von `main` (Ruleset, CODEOWNERS, Prüfungen) | Einzige Garantie für Qualität und Sicherheit, weil Marc keinen Code liest                                  |
| Windows-Anmeldungen (Browser-Sitzungen, Passwörter)    | Über Interop erreichbar; enthalten u. a. Marcs GitHub-Sitzung                                              |
| Ruf von Marc                                           | Beide Repos sind öffentlich; Bewerbungen verlinken auf das Schaufenster                                    |

## Angreifer

| Angreifer                                                  | Fähigkeiten                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1 Fehlgeleiteter Agent** (Fehler oder Prompt-Injection) | Läuft in WSL als Marcs Linux-Benutzer, kann Dateien lesen, Befehle ausführen, über Interop Windows-Programme starten, mit dem Bot-Token pushen. Der Wächter (`guard-rules.mjs`) ist eine zweite Linie, keine Garantie. |
| **A2 Fremder im Internet**                                 | Issues, Kommentare, Fork-PRs im öffentlichen Repo (Texte, die Agenten lesen); keine Schreibrechte                                                                                                                      |
| **A3 Dieb des Bot-Tokens**                                 | Alles, was der Bot darf, von überall, bis der Token abläuft oder widerrufen wird                                                                                                                                       |
| **A4 Kompromittierte Abhängigkeit oder Action**            | Code in `node_modules` (lokal und in CI) oder in einer eingebundenen GitHub Action                                                                                                                                     |
| **A5 Phishing gegen Marc**                                 | Unerwartete Anmeldefenster, Freigabe-Anfragen, gefälschte Links                                                                                                                                                        |

Außerhalb des Modells: Schadsoftware mit vollen Rechten auf Windows. Dagegen hilft kein Repo-Mittel;
das Modell sorgt nur dafür, dass die Agenten die Lage nicht verschlechtern.

## Angriffsflächen

1. Lokale Anmeldedaten: `~/.config/gh/hosts.yml`, `credential.helper` in Git, Windows
   Credential Manager, Browser-Sitzungen, noch gültige OAuth-Anmeldungen bei GitHub.
2. Token-Rechte des Bots und Rollen in beiden Organisationen.
3. Workflows bei `pull_request` (besonders `claude-review.yml` mit dem Secret).
4. Ruleset `main schützen`, CODEOWNERS, Tag-Ruleset `portfolio-v*`.
5. WSL-Interop (`cmd.exe`, `powershell.exe`, `*.exe` unter `/mnt/c/`).
6. Admin-Ablauf (ADR 0003, Abschnitt 4a) mit `GH_CONFIG_DIR`.

## Bedrohungen und Gegenmaßnahmen

Schweregrad = Einschätzung **vor** den Gegenmaßnahmen. Die Kennungen (z. B. `G-S1`) stehen in den
Akzeptanzkriterien der Teil-Issues unter „Sicherheits-Akzeptanzkriterien (aus #25)“.
„besteht“ = schon als Kriterium im Issue vorhanden, hier nur zugeordnet.

### Spoofing (Vortäuschen)

| ID   | Bedrohung                                                                                                                                                                                                                        | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                | Issue    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| G-S1 | Agent handelt weiter als Marc, weil dessen Login in WSL liegen bleibt (zweites Konto in `hosts.yml`).                                                                                                                            | hoch    | Marc meldet sich in WSL ab (besteht). Neu: `gh auth status` zeigt **genau ein** Konto, den Bot; im PR von #28 dokumentiert.                                                                                            | #27, #28 |
| G-S2 | **Alte Anmeldungen bleiben bei GitHub gültig:** `gh auth logout` (2.46.0) löscht nur lokal; der Git Credential Manager hat eine eigene OAuth-Freigabe. Eine übrig gebliebene Kopie (Backup, Windows) würde weiter funktionieren. | hoch    | Neu in #27 Teil A: nach dem Abmelden im Browser unter Settings → Applications → Authorized OAuth Apps **„GitHub CLI“ und „Git Credential Manager“ widerrufen**; Kontrolle: keiner der beiden Einträge steht mehr dort. | #27      |
| G-S3 | Git in WSL nutzt über `credential.helper` den Windows-Passwortspeicher und pusht als Marc.                                                                                                                                       | hoch    | Prüf- und Löschschritt in #27 Teil A (besteht). Windows-Einträge `git:https://github.com` gelöscht (besteht).                                                                                                          | #27      |
| G-S4 | **Untergeschobenes Anmeldefenster:** Ein Agent startet über Interop den Git Credential Manager oder `gh.exe`; es öffnet sich eine echte GitHub-Anmeldung, Marc bestätigt sie, der Agent erhält Marcs Token.                      | mittel  | Wächter sperrt diese Programme (besteht in #28). Neu für Marc (#27): „Erscheint ein GitHub-Anmelde- oder Freigabefenster, das du nicht selbst gestartet hast: abbrechen und dem Moderator melden.“                     | #27, #28 |
| G-S5 | Commits geben sich als Marc aus (`--author`, `GIT_AUTHOR_*`).                                                                                                                                                                    | niedrig | Wächter-Regel (besteht in #28). Die Rechte hängen am Token, nicht am Autor-Feld; deshalb niedrig.                                                                                                                      | #28      |

### Tampering (Manipulation)

| ID   | Bedrohung                                                                                                                                                                                                                                                | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                           | Issue    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| G-T1 | **Geänderte Workflow-Datei im Bot-Branch** läuft bei `pull_request` mit `CLAUDE_CODE_OAUTH_TOKEN`, bevor jemand prüft (Code-Owner-Review schützt nur den Merge).                                                                                         | hoch    | Token-Recht „Workflows“ **weglassen** (siehe Bewertung unten). Test in #28: Ein Push des Bots, der eine Datei unter `.github/workflows/` ändert, wird von GitHub abgelehnt. Rückfall-Token (Classic) ebenfalls **ohne** `workflow`.                                                                                                                               | #27, #28 |
| G-T2 | **Andere Wege vom Branch zum Secret** im Job `ai-review`: eine eingeschleuste `.mcp.json` (startet ein Programm), oder das Review-Modell wird per Prompt-Injection dazu gebracht, Prozessdaten (`/proc/…/environ`) zu lesen und als Kommentar zu posten. | hoch    | In `claude-review.yml`: (a) nach dem Checkout `.mcp.json` und `.claude/` aus dem Arbeitsordner löschen, bevor die Action läuft; (b) `Read` nur für den Arbeitsordner erlauben und `/proc` ausdrücklich sperren (`--disallowedTools`). Prüfbar am Workflow-Text und mit einem Test-PR, der eine `.mcp.json` enthält (Job-Log zeigt keinen gestarteten MCP-Server). | #28      |
| G-T3 | Bot mergt am Schutz vorbei (`--admin`, Bypass).                                                                                                                                                                                                          | hoch    | Bypass nur `User` Marc (umgesetzt in #26). Negativtests in #28 (besteht). Bis #28 gilt die Übergangsregel aus #23 (Agenten nutzen noch Marcs Login, der Bypass ist für sie also noch erreichbar).                                                                                                                                                                 | #28      |
| G-T4 | Übersprungener Pflicht-Check zählt als bestanden.                                                                                                                                                                                                        | hoch    | Umgesetzt in #26/#35 (Gate-Schritt, fail-closed). Regressionstest „Entwurf nie grün“ in #28 (besteht).                                                                                                                                                                                                                                                            | #28      |
| G-T5 | Bot ändert Regeldateien (`.github/`, `.claude/`, `CLAUDE.md`) ohne Marc.                                                                                                                                                                                 | hoch    | CODEOWNERS + Code-Owner-Review; Abnahmetest „`.claude/`-PR bleibt blockiert, bis Marc freigibt“ (besteht in #28).                                                                                                                                                                                                                                                 | #28      |
| G-T6 | Bot verschiebt oder löscht einen Release-Tag `portfolio-v*`.                                                                                                                                                                                             | mittel  | Tag-Ruleset (besteht in #32), Bewertung im n8n-Modell (N-T6).                                                                                                                                                                                                                                                                                                     | #32      |

### Repudiation (Abstreiten)

| ID   | Bedrohung                                                      | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                               | Issue |
| ---- | -------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| G-R1 | Nicht nachvollziehbar, ob Marc oder ein Agent etwas getan hat. | mittel  | Eigene Bot-Identität (Git-Autor und GitHub-Konto). Test-PR in #28 zeigt Autor und Committer = Bot (besteht über „Git-Identität“). Org-Audit-Log der Werkstatt-Org zeigt Bot-Aktionen. | #28   |

### Information Disclosure (Preisgabe)

| ID   | Bedrohung                                                                                                         | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                | Issue    |
| ---- | ----------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| G-I1 | **Bot-Token gelangt nach außen** (Agent gibt `hosts.yml` aus, Token in einem Log, Kommentar oder Commit).         | hoch    | Token eng (ein Repo, keine Admin-Rechte, 90 Tage, Org-Freigabe) (besteht). Neu: `Read`-Sperre für `~/.config/gh/**` in `.claude/settings.json` und Wächter-Sperre für `cat`/`grep`/`less`/`head`/`tail` auf diesen Pfad (mit Tests). GitHub Push-Schutz erkennt `github_pat_` (aktiv). Neu: Notfallanleitung „Bot-Token sperren“ auf Deutsch in `docs/einrichtung.md`. | #28      |
| G-I2 | Marcs Admin-Login aus dem Admin-Ablauf bleibt zurück (Wegwerf-Ordner nicht gelöscht, Anmeldung nicht widerrufen). | hoch    | Ablauf 4a (besteht, #27 Teil C). Neu: Kontrolle nach Schritt 8, dass „GitHub CLI“ nicht mehr unter Authorized OAuth Apps steht. Bewertung unten.                                                                                                                                                                                                                       | #27      |
| G-I3 | Abfluss von `CLAUDE_CODE_OAUTH_TOKEN` über einen Bot-Branch.                                                      | hoch    | G-T1 und G-T2.                                                                                                                                                                                                                                                                                                                                                         | #27, #28 |

### Denial of Service (Ausfall)

| ID   | Bedrohung                                                                                                                                                   | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                     | Issue |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| G-D1 | Bot-Token läuft ab, Agenten stehen still.                                                                                                                   | niedrig | Kalender-Erinnerung nach 80 Tagen (besteht in #27).                                                                                                                                                                                         | #27   |
| G-D2 | Marc verliert den Zugang zu seinem Konto (2FA-Gerät weg). Er ist einziger Owner beider Orgs.                                                                | mittel  | Neu in #27 Teil A: Wiederherstellungscodes für **Marcs eigenes** Konto prüfen und im Passwortmanager ablegen (für den Bot besteht der Schritt schon).                                                                                       | #27   |
| G-D3 | Ohne Workflows-Recht scheitert das Aktualisieren von Bot-Branches, wenn `main` Workflow-Dateien geändert hat (Dependabot aktualisiert Actions wöchentlich). | mittel  | Test in #28: Nach einer Workflow-Änderung auf `main` lässt sich ein bestehender Bot-Branch per `git rebase origin/main` + `git push --force-with-lease` aktualisieren. Scheitert das, entscheidet Marc über den Rückfall (Bewertung unten). | #28   |

### Elevation of Privilege (Rechteausweitung)

| ID   | Bedrohung                                                                                                                     | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                      | Issue    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| G-E1 | Bot erhält mehr Rechte als gedacht (Org-Owner, Maintain, Mitglied im Schaufenster).                                           | hoch    | Neu in #28: `gh api orgs/<werkstatt-org>/memberships/<bot> --jq .role` = `member`; Repo-Rolle des Bots = `write` (`gh api repos/<werkstatt-org>/CC-Setup/collaborators/<bot>/permission`); Bot ist nicht Mitglied der Schaufenster-Org (Abfrage liefert 404). Ergebnisse im PR dokumentiert. | #28      |
| G-E2 | **Agent nutzt Interop**, um als Marc Windows-Programme zu starten (Browser-Sitzungen entschlüsseln, Dateien auf `C:` ändern). | hoch    | Keine GitHub-Zugangsdaten auf Windows (besteht). Neu: Wächter sperrt zusätzlich direkte Windows-Kommandozeilen `cmd.exe`, `powershell.exe`, `pwsh.exe` (auch mit Pfad unter `/mnt/c/`), mit Tests. Interop bleibt an (Empfehlung unten).                                                     | #28      |
| G-E3 | Marcs Admin-Login wird wieder zum Standard-Login der Agenten (Rückfall in #23), z. B. durch normales `gh auth login`.         | hoch    | Nur Admin-Ablauf 4a (besteht in #27 Teil C). Der Wächter sperrt `gh auth` für Agenten (besteht).                                                                                                                                                                                             | #27, #28 |
| G-E4 | Rückfall auf Classic Token gibt mehr Rechte als nötig.                                                                        | mittel  | Nur mit Marcs Zustimmung (besteht in #28); Scopes genau `public_repo` und `read:org`, **ohne** `workflow` (neu, ändert ADR 0003 Abschnitt 3).                                                                                                                                                | #28      |

## Bewertung: Token-Recht „Workflows R/W“

**Problem:** Mit diesem Recht darf der Bot Dateien unter `.github/workflows/` pushen. Ein Workflow
läuft bei `pull_request` aus demselben Repo in der Fassung des Branches und mit den Repo-Secrets.
Ein Agent (Fehler oder Prompt-Injection) könnte also einen Branch pushen, dessen Workflow
`CLAUDE_CODE_OAUTH_TOKEN` ausgibt; das passiert **vor** jedem Review. Die Code-Owner-Regel
verhindert nur den Merge.

**Optionen:**

| Option                                            | Wirkung                                                                                                                                                                                              | Aufwand für Marc                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **1. Recht weglassen (empfohlen)**                | GitHub lehnt jeden Push des Bots ab, der Workflow-Dateien ändert. Der direkte Weg zum Secret ist zu.                                                                                                 | Selten: Workflow-Änderungen (ein paar pro Jahr) überträgt Marc im Browser. |
| 2. Secret in ein Environment mit Pflicht-Freigabe | Das Secret gäbe es nur nach Marcs Klick. `ai-review` läuft aber bei **jedem** PR; Marc müsste jeden PR freigeben. Eine Einschränkung auf Branches hilft nicht, weil PR-Läufe auf PR-Branches laufen. | Hoch, macht Auto-Merge sinnlos. Verworfen.                                 |
| 3. Restrisiko akzeptieren                         | Kein Schutz vor G-T1.                                                                                                                                                                                | Keiner.                                                                    |

**Empfehlung: Option 1.** Ablauf für die seltenen Workflow-Änderungen (in die
Moderator-Anweisungen, #28): Der Agent pusht alles außer der Workflow-Datei und legt deren
vollständigen Inhalt als Datei im PR-Kommentar oder als Vorlage unter einem nicht ausführbaren
Pfad ab; Marc fügt die Datei im Browser auf dem PR-Branch ein („Add file“ bzw. Stift-Symbol →
„Commit changes“). Da die Datei unter `.github/` liegt, muss Marc den PR ohnehin freigeben.
Dependabot ist nicht betroffen (eigene Rechte).

**Was offen ist (Test in #28, G-D3):** Ob GitHub auch das Aktualisieren eines Bot-Branches
ablehnt, wenn `main` inzwischen Workflow-Dateien geändert hat. Mit `rebase` enthalten die neu
gepushten Commits keine Workflow-Änderung, das sollte gehen; ein Merge-Commit von `main` in den
Branch dagegen enthält sie. Scheitert auch der Rebase, ist Option 3 vertretbar, **aber nur
zusammen mit G-T2** und mit dem Wissen: Ein Abfluss des Secrets kostet Marc schlimmstenfalls
Nutzung seines Claude-Abos, bis er den Token neu erzeugt (Claude-Konto → Token widerrufen,
Secret ersetzen). Dann entscheidet Marc.

**Warum G-T2 trotzdem nötig ist:** Ohne Workflows-Recht bleibt der Weg über Dateien, die die
**unveränderte** `claude-review.yml` aus dem Branch liest. `--setting-sources user` verhindert
schon, dass Projekt-Einstellungen und Hooks aus `.claude/` geladen werden. Ob Claude Code eine
`.mcp.json` aus dem Branch ohne Zustimmung startet, ist nicht dokumentiert; das Löschen vor dem
Start kostet eine Zeile und macht die Frage gegenstandslos.

## Bewertung: WSL-Interop einschränken?

Interop erlaubt Programmen in WSL, Windows-Programme zu starten. Abschalten
(`[interop] enabled=false` in `/etc/wsl.conf`) würde Folgendes brechen:

- Browser-Anmeldungen aus WSL: `gh auth login --web` (Admin-Ablauf 4a), die n8n-MCP-Anmeldung
  in Claude Code (`/mcp` → Authenticate) und die Claude-Code-Anmeldung selbst. Man müsste
  Adressen jedes Mal von Hand in den Browser kopieren.
- Die Dashboard-Verknüpfung (#12) ist **nicht** betroffen: Sie startet von Windows aus `wsl.exe`,
  das ist die andere Richtung.

Was Abschalten **nicht** verhindert: Lesen von Dateien unter `/mnt/c/` (das regelt `automount`,
nicht Interop). Was es verhindert: Entschlüsseln von Browser-Sitzungen und Starten von
Passwort-Programmen unter Windows.

**Empfehlung: Interop jetzt nicht abschalten.** Begründung: Die wichtigsten Zugangsdaten
(GitHub) liegen nach #27 Teil A nicht mehr auf Windows; der Wächter sperrt Passwort-Programme und
die Windows-Kommandozeilen (G-E2); die Agenten laufen nicht unbeaufsichtigt. **Neu bewerten**,
sobald Agenten ohne Marcs Beisein länger laufen (z. B. nachts) oder Fremdinhalte in großer Menge
verarbeiten; dann Interop abschalten und Anmeldungen per kopierter Adresse erledigen.

## Bewertung: Admin-Ablauf (ADR 0003, Abschnitt 4a)

**Ablauf:** Kein Agent läuft → Wegwerf-Ordner (`GH_CONFIG_DIR=$(mktemp -d)`, Rechte `0700`) mit
`trap … EXIT` → Anmeldung per Browser mit Dateispeicher → Aufgabe → Abmelden und Ordner löschen →
**Widerruf im Browser** → Kontrolle (Bot aktiv, kein `/tmp/tmp.*` übrig).

**Schwachstellen und Bewertung:**

- Die installierte GitHub-CLI ist 2.46.0 (geprüft mit `gh --version`). Sie widerruft beim
  Abmelden nicht; OAuth-Anmeldungen der GitHub-CLI laufen nicht ab. Vergisst Marc Schritt 8,
  bleibt bei GitHub eine gültige Anmeldung, deren einzige Kopie aber gelöscht ist. Gefährlich
  wird das nur, wenn die Kopie doch überlebt (Absturz vor dem Löschen) → Schritt 9 fängt das ab.
- Während der Admin-Sitzung liegt Marcs Login als Datei in `/tmp/tmp.*`, lesbar für jeden
  Prozess von Marcs Linux-Benutzer. Deshalb Schritt 1 (kein Agent läuft). Ein vorher gestarteter
  Hintergrundprozess (z. B. Dashboard-Sammeldienst) nutzt weiter `~/.config/gh` und liest den
  Wegwerf-Ordner nicht; Restrisiko gering.
- `trap … EXIT` greift beim normalen Beenden und Schließen des Fensters, nicht bei einem harten
  Absturz von WSL; deshalb die Kontrolle in Schritt 9.

**Vergleich mit einem Fine-grained Token mit 1 Tag Laufzeit:**

| Kriterium             | OAuth im Wegwerf-Ordner (heute)                | Fine-grained Token, 1 Tag                                                                                              |
| --------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Ablauf                | Nie; Widerruf per Hand (Schritt 8)             | Automatisch nach 1 Tag                                                                                                 |
| Reichweite            | Alles, was Marc darf (u. a. Scope `repo`)      | Nur gewählte Org und Rechte                                                                                            |
| Handgriffe            | Browser-Anmeldung, ein Klick zum Widerruf      | Jedes Mal 5–8 Rechte richtig wählen, je Organisation ein eigener Token, Token kopieren und einfügen                    |
| Fehlerrisiko für Marc | Widerruf vergessen (Folge: siehe oben, gering) | Falsche Rechte (Skript scheitert oder Token zu weit); kopierter Token bleibt im Windows-Zwischenablage-Verlauf (Win+V) |

**Ergebnis:** Der bestehende Ablauf bleibt. Er ist für einen Nicht-Entwickler einfacher und
nicht wesentlich unsicherer. Ergänzt wird nur eine Kontrolle nach Schritt 8 („GitHub CLI“ steht
nicht mehr in der Liste, G-I2). Optional später: GitHub-CLI auf ≥ 2.106.0 aktualisieren (dann
widerruft `gh auth logout` selbst); das braucht eine neue Paketquelle und ist deshalb ein eigenes
Issue, falls Marc es möchte.

## Bewertung: zusätzlicher Secret-Scanner (z. B. gitleaks)

**Nicht nötig.** GitHub Secret Scanning mit Push-Schutz ist für öffentliche Repos kostenlos und
auf CC-Setup aktiv; im Schaufenster wird es eingeschaltet (#32). Für n8n-Exporte gibt es die
eigene, strengere Prüfung (#36). gitleaks wäre ein zusätzliches Programm mit eigener
Konfiguration, ohne neue Fundarten für diesen Anwendungsfall. Neu bewerten, falls ein Repo
privat wird (dann kein kostenloses Secret Scanning).

## Restrisiken (in einfachen Worten, für Marc)

- **Agenten laufen auf deinem PC mit deinen Rechten.** Ein vollständig übernommener Agent kann
  Windows-Programme starten und Dateien lesen. Der Wächter macht das schwer, aber nicht
  unmöglich. Deshalb gilt: keine wichtigen Zugangsdaten auf dem PC speichern, die die Agenten
  nicht brauchen.
- **Was nicht unter `.github/` oder `.claude/` liegt, wird ohne dich gemergt,** wenn CI und das
  KI-Review grün sind. Ein geschickt getarnter Fehler kann so auf `main` landen. Das ist der
  Preis dafür, dass du keinen Code lesen musst; die Prüfungen fangen die meisten Fälle ab.
- **Ein gestohlener Bot-Token** erlaubt bis zu 90 Tage lang Pushes und PRs. Er kann nichts
  einstellen und nicht am Schutz vorbei mergen. Bei Verdacht: Token in der Werkstatt-Org sperren
  (Anleitung in `docs/einrichtung.md`, G-I1).
- **Wenn du eine Anmeldung im Browser bestätigst, die du nicht selbst gestartet hast,** bekommt
  der Absender deine Rechte. Im Zweifel abbrechen.
- **Das KI-Review kann getäuscht werden** (es ist selbst ein Sprachmodell). Es ist eine von vier
  Prüfungen, nicht die einzige.

## Prüfung im Review

Der Security-Agent prüft jeden PR zu #27 (Anleitung), #28 und #32 gegen die Kennungen oben. Ein
PR, der eine als „hoch“ eingestufte Gegenmaßnahme seines Issues nicht umsetzt oder nicht
nachweist, ist blockierend.
