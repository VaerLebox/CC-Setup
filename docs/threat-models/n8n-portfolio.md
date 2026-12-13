# Bedrohungsmodell: n8n-Portfolio (Werkstatt, Export, Schaufenster)

- Stand: 2026-12-11 (überarbeitet in #75 für das README-Schaufenster, ADR 0005; ergänzt in #120
  für Unter-Workflows, ADR 0006)
- Issues: #25 (erste Fassung, Teil von #24), #75 (Überarbeitung, Teil von #33), #120
  (Unter-Workflows, Abschnitt [Ergänzung ADR 0006](#ergänzung-adr-0006-unter-workflows-120))
- Grundlage: ADR `docs/adr/0004-n8n-portfolio.md` mit Marcs Entscheidungen E2 (WSL im
  Mirrored-Modus), E3 (nur statische Bilder), E4 (Veröffentlichen per Pull aus dem
  Schaufenster-Repo); ADR `docs/adr/0005-n8n-portfolio-readme-showcase.md` (README-Repo statt
  Webseite, echte Screenshots, saubere Release-Historie); Identität und Organisationen: ADR 0003
  und [github-identity.md](github-identity.md)
- **Entscheidung E5** (ADR 0005 §6, Marc, 2026-12-10): **Variante B** = privates Repo
  `portfolio-publisher` mit Deploy-Key. Alle Kriterien für Variante B gelten ab sofort. Variante A
  (`GITHUB_TOKEN` im öffentlichen Repo, bisheriger Weg aus #32) ist **verworfen**, weil sie
  Workflow-Datei, Einrichtungs-Commit und Protokolle öffentlich macht (Trennungsziel N-I14).
- Methode: STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service,
  Elevation of Privilege)

## Kurzfassung (für Marc)

Das Portfolio zeigt deine n8n-Workflows öffentlich. Die größten Risiken und was wir dagegen tun:

1. **Echte Schlüssel oder persönliche Daten landen öffentlich im Netz.** Schon CC-Setup ist
   öffentlich; alles, was ein Agent dorthin pusht, ist sofort sichtbar, auch in einem Branch.
   Dagegen: Ein Bereinigungs-Werkzeug behält nur bekannte, harmlose Felder („Allowlist“), eine
   strenge Prüfung bricht im Zweifel ab, und das gilt auch für alle README-Texte. Für dich:
   **Schlüssel aus der Bachelorarbeit vorher beim Anbieter ungültig machen** und gespeicherte
   Testdaten in den kopierten Workflows löschen.
2. **Agenten bauen in n8n etwas, das auf deinem Windows-PC Schaden anrichtet.** n8n läuft auf
   Windows mit deinen Rechten. Neuere n8n-Versionen sperren gefährliche Bausteine (z. B.
   „Execute Command“) von Haus aus. Dagegen: Diese Sperren nicht lockern, n8n aktuell halten,
   Agenten nur als eigener n8n-Nutzer mit Testzugängen.
3. **Dein PC wird im Heimnetz sichtbar.** Der Mirrored-Modus kann Programme in WSL für andere
   Geräte im WLAN erreichbar machen. Dagegen: ein einmaliger Firewall-Befehl, n8n nur auf
   `127.0.0.1`, alle Agenten-Dienste nur auf `127.0.0.1`.
4. **Die Veröffentlichung wird missbraucht** und zeigt fremde Inhalte unter deinem Namen.
   Dagegen: Nur du startest sie, nur geprüfter Code aus `main` läuft dabei, und das Skript, das
   den Release-Commit baut, darf nur mit deiner Freigabe geändert werden. Der Schreibschlüssel
   (Deploy-Key im privaten Repo `portfolio-publisher`) kommt nie mit Code aus CC-Setup in
   Berührung.
5. **Neu: Screenshots und Historie verraten mehr als gewollt.** Bilddateien tragen versteckte
   Zusatzdaten (Programm, Zeit, manchmal Namen); auf dem Bild selbst kann dein Benutzername oder
   ein anderer Workflow-Name stehen; Commits oder Protokolle können auf dein Konto und CC-Setup
   zeigen. Dagegen: Zusatzdaten werden beim Übernehmen automatisch entfernt und überall geprüft,
   du siehst dir jedes Bild vor dem Release an (Checkliste in #81), und eine Prüfung sucht in
   allen Texten nach Verweisen auf die Werkstatt. Weil die Veröffentlichung aus dem privaten Repo
   läuft (E5 = B), enthält das Schaufenster keine Workflow-Datei und keine Protokolle.

## Systemüberblick und Vertrauensgrenzen

```text
 Windows (Marcs Benutzer)                         | WSL2 (Mirrored-Modus)
                                                  |
 n8n (node.exe) an 127.0.0.1:5678 ---------------+--- Claude Code (Agenten)
   Nutzer Marc (Owner, echte Zugangsdaten)        |     MCP (OAuth als claude-agents)
   Nutzer claude-agents (Member, Testzugänge)     |     pull: API-Schlüssel nur lesen
   Code-Knoten laufen auf Windows (Task-Runner)   |       ~/.config/cc-setup/n8n.env (0600)
                                                  |       Rohdatei ~/.local/share/cc-setup/n8n-raw/
 Browser (Marc) -> Screenshot (PNG)               |     screenshot: PNG ohne Metadaten
   Desktop\n8n-portfolio-screenshots\<slug>.png --+-->  apps/n8n-portfolio/workflows/<slug>/
                                                  |
 Heimnetz (Handy, Gäste) --X-- Hyper-V-Firewall --+
 -------------------------------------- Internet -------------------------------------------
 CC-Setup (öffentlich): PR → CI (check) → main → Tag portfolio-vX.Y.Z (unveränderlich)

 Veröffentlichung (E5 = B):
 portfolio-publisher (privat, nur Marc): Marc klickt "Run workflow"
   Job build    (lesend, kein Secret): CC-Setup am Tag, pnpm install, check, build, Artefakt
   Job assemble (kein Secret): Commit-Skript aus CC-Setup am SHA → Release-Commit → Git-Bundle
   Job push     (Deploy-Key, kein CC-Setup-Code): Bundle prüfen → push main + Tag vX.Y.Z
 n8n-automation-portfolio (öffentlich, Actions aus, keine .github/) → Besucher (Firmen)
```

Vertrauensgrenzen:

- **TB1 n8n ↔ Agenten:** MCP und API; n8n führt Code auf Windows aus, den Agenten bauen.
- **TB2 Rohdaten ↔ Repo:** Nur der Bereiniger (`pull`) und die Bild-Übernahme (`screenshot`)
  dürfen Daten aus n8n bzw. von Marcs Desktop ins Repo bringen.
- **TB3 Repo ↔ Öffentlichkeit:** Alles Gepushte und alle CI-Logs sind öffentlich.
- **TB4 CC-Setup ↔ Veröffentlicher:** Code aus CC-Setup läuft im Veröffentlichungs-Workflow.
  Er läuft ohne Schreibrecht; nur Daten (Git-Bundle) überqueren die Grenze zum Push-Job mit
  Deploy-Key.
- **TB5 Schaufenster ↔ Besucher:** GitHub rendert die READMEs (bereinigt HTML, lädt externe
  Bilder über seinen Proxy); Downloads laufen in fremden n8n-Instanzen.
- **TB6 Heimnetz ↔ PC:** Andere Geräte im WLAN.
- **TB7 Schaufenster ↔ Marcs übrige GitHub-Identität:** Besucher sollen nur das Schaufenster
  sehen; jede Spur zu Marcs Konto oder CC-Setup überquert diese Grenze.

## Werte

| Wert                                                          | Warum schützenswert                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Marcs n8n-Daten (echte Zugangsdaten, Workflows, Ausführungen) | Zugänge zu fremden Diensten (Kosten, Daten); dürfen den Agenten nie sichtbar werden  |
| Inhalt der Prototypen aus der Bachelorarbeit                  | Kann Schlüssel, E-Mail-Adressen, Firmennamen und Testdaten enthalten                 |
| Windows-PC (n8n läuft als Marc)                               | Code aus n8n-Workflows läuft dort                                                    |
| n8n-API-Schlüssel und MCP-Anmeldung                           | Zugriff auf die Workflows des Agenten-Nutzers                                        |
| Inhalt und Ruf des Schaufensters                              | Bewerbungen verlinken darauf; Besucher laden Workflows herunter und führen sie aus   |
| Screenshots (Pixel und Datei-Metadaten)                       | Zeigen Marcs n8n-Oberfläche; Metadaten können Programm, Zeit, Gerät, Namen enthalten |
| Trennung Schaufenster ↔ Marcs Konto/CC-Setup                  | Marcs ausdrücklicher Wunsch: Besucher sehen nur das Schaufenster                     |
| Deploy-Key mit Schreibrecht                                   | Schreibzugang zum öffentlichen Schaufenster, dauerhaft gültig bis zum Austausch      |
| `CLAUDE_CODE_OAUTH_TOKEN`, Bot-Token                          | Siehe [github-identity.md](github-identity.md)                                       |

## Angreifer

| Angreifer                                     | Fähigkeiten                                                                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1 Fehlgeleiteter Agent**                   | Fehler oder Prompt-Injection (auch über Texte in Workflows, Knoten-Beschreibungen, Webseiten); hat MCP, Bot-Token, Dateizugriff in WSL              |
| **A2 Gerät im Heimnetz**                      | Netzwerkzugriff auf die IP des PCs                                                                                                                  |
| **A3 Bösartige Webseite** in Marcs Browser    | Kann Anfragen an `127.0.0.1` auslösen (auch per DNS-Rebinding)                                                                                      |
| **A4 Mitleser im Internet**                   | Liest Repo-Historie, Branches und CI-Logs von CC-Setup sowie das Schaufenster samt Historie                                                         |
| **A5 Kompromittierte Abhängigkeit**           | Code in `node_modules` beim `pnpm install` (lokal, CI, Job `build` des Veröffentlichers) und eine kompromittierte GitHub-Action                     |
| **A6 Fremdes Programm mit OAuth-Anmeldelink** | Versucht, über eine eigene Rückruf-Adresse eine MCP-Anmeldung von Marc zu erschleichen                                                              |
| **A7 Neugieriger Besucher (OSINT)**           | Recruiter oder Dritter, der vom Schaufenster aus Verbindungen zu Marcs anderen GitHub-Inhalten sucht (Commit-Autoren, Links, Protokolle, Bilddaten) |

## Angriffsflächen

1. n8n auf Windows: Web-Oberfläche, REST-API, MCP-Endpunkt `/mcp-server/http`, Webhooks.
2. MCP-Werkzeuge und die OAuth-Anmeldung (Rückruf-Adresse).
3. `pull`: Konfigurationsdatei, HTTP-Aufruf, Rohdatei, Bereiniger.
4. Prüfung `check` und die Ausnahmen `allowedValues`.
5. Alle Dateien, die veröffentlicht werden (`README.md`, `LICENSE`, `CHANGELOG.md`,
   `workflows/<slug>/{workflow.json,README.md,screenshot.png}`), und die Quell-Dateien
   `portfolio.json` und `meta.json`.
6. Befehl `screenshot`: Quelldatei von Marcs Desktop, PNG-Parser, Zielpfad.
7. Veröffentlichungs-Workflow im privaten Repo `portfolio-publisher`, Artefakte, Git-Bundle,
   Tags, Rulesets, Deploy-Key.
8. Öffentliche Metadaten: Commit-Autoren und -Nachrichten, Tags, Actions-Protokolle,
   Org-Profil und -Mitgliedschaften.
9. Netzwerk: Mirrored-Modus, Bindeadressen, Hyper-V-Firewall.

## Bedrohungen und Gegenmaßnahmen

Schweregrad = Einschätzung **vor** den Gegenmaßnahmen. „besteht“ = schon Kriterium im Issue.
Die Kennungen stehen in den Issues unter „Sicherheits-Akzeptanzkriterien (aus #25)“ bzw.
„Sicherheits-Akzeptanzkriterien (aus #75)“. Zeilen, die in #75 geändert oder neu sind, tragen
**(#75)** hinter der Kennung. Kriterien P1–P10 stehen im Abschnitt
[Bewertung](#bewertung-vertrauenskette-der-veröffentlichung).

### Spoofing (Vortäuschen)

| ID   | Bedrohung                                                                                                                                | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                  | Issue    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| N-S1 | **OAuth-Rückruf an fremde Adresse** (A6): Standard „jede URL“ erlaubt einem fremden Programm, sich per Anmeldelink MCP-Zugriff zu holen. | hoch    | „Only trusted URLs“ mit nur `http://localhost:33418/callback` (besteht in #27 B). Neu: Kontrolle, dass die Liste nur diese Adresse (ggf. zusätzlich `http://127.0.0.1:33418/callback`) enthält.                                                                                                                                          | #27      |
| N-S2 | MCP-Anmeldung versehentlich als **Marc** (Owner) statt `claude-agents`: Agenten sähen alle Workflows.                                    | hoch    | Anmeldung im privaten Fenster als `claude-agents` (besteht). Neu in #28: `mcp__n8n__search_projects` zeigt nur das persönliche Projekt von `claude-agents`; Ergebnis im PR dokumentiert.                                                                                                                                                 | #27, #28 |
| N-S3 | API-Schlüssel versehentlich als Owner oder mit zu vielen Rechten erzeugt.                                                                | mittel  | Erzeugung als `claude-agents` mit `workflow:read`/`workflow:list` (besteht). Neu in #30: manuelle Prüfung im PR: `GET /api/v1/credentials` und `POST /api/v1/workflows` mit dem Schlüssel → `403`; ein Workflow von Marc → `403`/`404`.                                                                                                  | #30      |
| N-S4 | **n8n im Heimnetz erreichbar** (A2): Anmeldeversuche, Webhooks, Lücken der Oberfläche.                                                   | hoch    | `N8N_LISTEN_ADDRESS=127.0.0.1` (besteht). Neu in #27 B: Kontrolle mit `Get-NetTCPConnection -LocalPort 5678 -State Listen \| Select-Object LocalAddress` zeigt nur `127.0.0.1` (sprachunabhängig, ohne Browser-Verbindungen); optional alte Windows-Firewall-Freigabe „Node.js JavaScript Runtime“ abschalten (zusätzliche Absicherung). | #27      |

### Tampering (Manipulation)

| ID             | Bedrohung                                                                                                                                                                                     | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Issue    |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| N-T1           | Agent ändert oder löscht Marcs echte Workflows.                                                                                                                                               | hoch    | Eigener Nutzer `claude-agents` (Member), Freigabe pro Workflow, Werkzeug-Liste mit Sperren für Veröffentlichen/Archivieren (besteht in #27 B, #28).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | #27, #28 |
| N-T2           | Agent löst echte Aktionen aus (Mails, Kosten).                                                                                                                                                | mittel  | Nur Testzugänge im Agenten-Nutzer, `execute_workflow` gesperrt (besteht).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | #27, #28 |
| N-T3           | **Code-Ausführung auf Windows** über Knoten, die Agenten bauen und mit `test_workflow` starten (Execute Command, Datei-Knoten, Ausbruch aus dem Code-Knoten).                                 | hoch    | n8n 2.x sperrt Execute Command/LocalFileTrigger, Umgebungsvariablen im Code-Knoten und Dateizugriff außerhalb `~/.n8n-files` von Haus aus ([2.0 Breaking Changes](https://docs.n8n.io/2-0-breaking-changes)). Neu in #27 B: diese Sperren nicht lockern (keine Variablen `NODES_EXCLUDE`, `N8N_BLOCK_ENV_ACCESS_IN_NODE`, `N8N_RESTRICT_FILE_ACCESS_TO` setzen; Kontrolle per Befehl) und n8n monatlich aktualisieren. Neu in #33: n8n-Version vor der Veröffentlichung = aktuelles `stable`.                                                                                                                                                          | #27, #33 |
| N-T4           | Bösartige oder kaputte Rohdaten bringen den Bereiniger dazu, etwas durchzulassen (z. B. `__proto__`-Schlüssel, extreme Verschachtelung).                                                      | mittel  | Allowlist, Eingabe unverändert (besteht). Neu in #29: Schlüssel `__proto__`, `constructor`, `prototype` werden abgelehnt (Befund) oder nie übernommen; Verschachtelungstiefe begrenzt (z. B. 64), Test für beides.                                                                                                                                                                                                                                                                                                                                                                                                                                     | #29      |
| N-T5           | **Ausnahme für ein echtes Geheimnis:** Ein Agent trägt einen echten Schlüssel in `allowedValues` ein; der PR wird ohne Marc gemergt.                                                          | hoch    | Neu in #36: Befunde der Arten `secret-pattern` und `high-entropy` lassen sich **nicht** per `allowedValues` freigeben (Test). Für alle anderen Arten bleibt die Ausnahme mit Pfad, Wert und Begründung (besteht). Ergänzt in #77 (#75): auch `workshop-reference` und private URLs sind nie freigebbar (Test je Art).                                                                                                                                                                                                                                                                                                                                  | #36, #77 |
| N-T6           | Release-Tag zeigt auf ungeprüften Code (Tag verschoben, Tag auf Commit außerhalb von `main`).                                                                                                 | hoch    | Tag-Ruleset ohne Bypass für den Bot; Job `build` prüft „Tag-Commit ist Vorfahre von `main`“ (besteht in #32).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | #32      |
| N-T7 (#75)     | **Vertrauenskette der Veröffentlichung:** Code aus CC-Setup (Bot-Code erreicht `main` per Auto-Merge) baut den Release-Commit und übergibt ihn als Git-Bundle an den Push-Job mit Deploy-Key. | hoch    | #79 Teil 1: `publish/assemble-release.mjs` eine Datei, nur `node:`-Module (Test prüft Importe), CODEOWNERS, Checkout am exakten SHA aus `build`; Artefakt-Allowlist: nur reguläre Dateien mit Endung `.md`, `.json`, `.png` oder Name `LICENSE`; Symlinks, `..`, Pfade mit führendem Punkt und `.github/` → Abbruch; Gesamtgröße ≤ 20 MB; jede `.png` besteht die Chunk-Allowlist (dieselbe Liste wie #78, Test vergleicht beide). HTML-/CSP-Prüfung entfällt. #79 Teil 2: `assemble` ohne Secret und ohne Schreibrecht; Push-Job ohne CC-Setup-Code; Bundle wird wie fremde Daten geprüft (P1–P10). Ergänzt in #120: Unter-Workflow-Dateien → U8–U10. | #79      |
| N-T8           | Eingabe `version` wird zur Befehlsinjektion.                                                                                                                                                  | mittel  | SemVer-Prüfung, Übergabe über `env:` (besteht in #32). Gilt für alle drei Jobs (#79 Teil 2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | #32, #79 |
| N-T9 (#75 neu) | **Befehl `screenshot` liest oder schreibt die falsche Datei** (A1 oder Tippfehler): Symlink als Quelle, Slug mit `../`, Überschreiben anderer Dateien.                                        | mittel  | #78: Slug mit den bestehenden Slug-Regeln geprüft, Ordner `workflows/<slug>/` muss existieren; Ziel ist immer genau `workflows/<slug>/screenshot.png` (aufgelöster Pfad liegt unter `workflows/`, Test mit `../x`); Quelle per `lstat` als reguläre Datei geprüft (Symlink, Ordner → Abbruch, Test); Größe per `stat` vor dem Lesen (> 2 MB → Abbruch ohne Lesen); Fehlermeldungen nennen keine Pfade außer dem übergebenen Argument.                                                                                                                                                                                                                  | #78      |

### Repudiation (Abstreiten)

| ID         | Bedrohung                                                                                                                         | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                        | Issue    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| N-R1 (#75) | Unklar, welcher Stand von CC-Setup veröffentlicht wurde (der Quell-Commit steht nicht mehr in der öffentlichen Commit-Nachricht). | niedrig | #79 Teil 1: Commit-Nachricht exakt `release: vX.Y.Z` (Test gegen `^release: v\d+\.\d+\.\d+$`, kein SHA, kein Repo-Name). Zuordnung `vX.Y.Z` ↔ unveränderlicher Tag `portfolio-vX.Y.Z` in CC-Setup (Tag-Ruleset, N-T6); Job `build` bricht ab, wenn der Tag fehlt, und schreibt den Quell-SHA ins Protokoll des privaten Repos `portfolio-publisher`. Dokumentiert in `docs/einrichtung.md` §7. | #32, #79 |

### Information Disclosure (Preisgabe)

| ID              | Bedrohung                                                                                                                                                                                                             | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Issue         |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| N-I1            | **Geheimnisse und persönliche Daten im Export** (Zugangsdaten-Verweise, Header, `pinData`, URLs, Code- und Notiz-Knoten).                                                                                             | hoch    | Allowlist-Bereiniger, fail-closed Prüfung, synthetische Testdaten (besteht in #29, #36). Ergänzt in #120: eingebettetes Workflow-JSON → U1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | #29, #36      |
| N-I2 (#75)      | **Preisgabe über Begleittexte:** Agenten schreiben in die README-Dateien, `CHANGELOG.md`, `meta.json` oder `portfolio.json` Daten, die sie über MCP gesehen haben.                                                    | hoch    | #77: `checkMarkdown` läuft auf **jeder** `.md` (`showcase/README.md`, jede `workflows/<slug>/README.md`, `CHANGELOG.md`) mit allen Textregeln (Geheimnis-Muster, hohe Entropie, E-Mail außer `example.*`, lokale Pfade, private URLs, IP-Adressen) auf dem **Rohtext** inklusive Codeblöcken und HTML-Kommentaren (Test je Regel und je Datei). JSON-Dateien wie bisher. `build` prüft die Ausgabe in `dist/showcase/` erneut mit allen Regeln; `meta.json` wird nie kopiert (Test). `allowedValues`-Pfade der Form `README.md:<zeile>` gelten nur für genau diese Datei und Zeile (Test).                                                   | #77           |
| N-I3            | **Öffentlich durch Pushen:** Ein Branch ist sofort öffentlich, auch wenn CI danach rot wird.                                                                                                                          | hoch    | `pull` schreibt nur nach bestandener Prüfung (besteht in #30); `check` läuft in `pnpm verify` (besteht). Neu in #36: README des Pakets beschreibt den Notfall „Geheimnis gepusht“: zuerst beim Anbieter widerrufen, dann Marc informieren; Löschen aus Git allein reicht nicht.                                                                                                                                                                                                                                                                                                                                                              | #36           |
| N-I4            | Rohdaten landen im Repo oder in einem synchronisierten Ordner.                                                                                                                                                        | hoch    | Rohdatei nur unter `~/.local/share/cc-setup/n8n-raw/` (besteht in #30), Lesesperre für Agenten (besteht in #28).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | #28, #30      |
| N-I5            | API-Schlüssel gelangt in Logs, Fehlermeldungen oder das Repo.                                                                                                                                                         | mittel  | Datei außerhalb des Repos, `0600`, Lesesperre, Fehlermeldungen ohne Schlüssel (besteht). Wirkung begrenzt: Der Schlüssel liest nur Workflows des Agenten-Nutzers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | #28, #30      |
| N-I6            | **Schlüssel geht über eine Weiterleitung an einen anderen Rechner:** `fetch` folgt Weiterleitungen und schickt eigene Header wie `X-N8N-API-KEY` mit.                                                                 | mittel  | Nur `http://127.0.0.1:<port>` (besteht). Neu in #30: `fetch` mit `redirect: 'error'`; Test: eine `302`-Antwort führt zum Abbruch ohne zweite Anfrage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | #30           |
| N-I7            | **Daten aus der Bachelorarbeit beim Agenten-Nutzer:** Die importierten Prototypen enthalten evtl. fest eingetragene Schlüssel und gespeicherte Testdaten; Agenten lesen sie per MCP (und damit auch der KI-Anbieter). | hoch    | Neu in #27 B: vor dem Import alle noch aktiven Schlüssel aus der Arbeit beim Anbieter widerrufen; nach dem Import in jedem kopierten Workflow gespeicherte Testdaten löschen („Unpin“). Neu in #33: die Prototypen enthalten keine personenbezogenen Daten (Bestätigung im PR).                                                                                                                                                                                                                                                                                                                                                              | #27, #33      |
| N-I8            | Befunde der Prüfung zeigen Geheimnisse im öffentlichen CI-Log.                                                                                                                                                        | hoch    | Maskierte Ausgabe mit Test (besteht in #36). Gilt auch für die neuen Befund-Arten aus #77/#78 (Test: Befundtext enthält den gefundenen Wert nur maskiert).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | #36, #77, #78 |
| N-I9 (#75)      | Besucher des Schaufensters werden an Dritte verraten (externe Bilder, Tracking-Pixel, dynamische Badges).                                                                                                             | niedrig | Keine eigene Seite, keine CSP mehr; GitHub lädt externe Bilder über seinen Proxy. #77: Bild-Ziele nur relativ innerhalb des Schaufensters oder `https://img.shields.io/badge/…` (nur statische Badges); Link-Ziele nur relativ oder `https://` auf `n8n.io`/`docs.n8n.io`; `http:`, `data:`, `javascript:`, protokoll-relative `//`-Adressen und andere Hosts → `markdown-link` (Test je Fall).                                                                                                                                                                                                                                              | #77           |
| N-I10 (#75)     | **WSL-Dienste im Heimnetz** durch den Mirrored-Modus (A2).                                                                                                                                                            | hoch    | Neu in #27 B: Hyper-V-Firewall für WSL auf „eingehend blockieren“ (siehe unten). Regel „jeder Dienst in WSL bindet an `127.0.0.1`“: Dashboard (besteht in #10, #12). Das Portfolio hat keinen Server mehr (keine Seite, keine Vorschau).                                                                                                                                                                                                                                                                                                                                                                                                     | #10, #27      |
| N-I11           | DNS-Rebinding (A3) gegen n8n auf `127.0.0.1`.                                                                                                                                                                         | niedrig | Die API braucht Sitzungs-Cookie oder Schlüssel; Cookie gehört zu `127.0.0.1`, nicht zur fremden Domain. Webhooks sind ohnehin ohne Anmeldung aufrufbar (unverändert gegenüber heute). Restrisiko akzeptiert.                                                                                                                                                                                                                                                                                                                                                                                                                                 | –             |
| N-I12 (#75 neu) | **Bild-Metadaten** (Text-Chunks, Zeitstempel, EXIF, Farbprofil-Namen) verraten Programm, Gerät, Zeit, Benutzer- oder Rechnernamen (A7).                                                                               | mittel  | #78: `stripPngMetadata` übernimmt nur `IHDR`, `PLTE`, `tRNS`, `gAMA`, `cHRM`, `sRGB`, `pHYs`, `IDAT`, `IEND`; `checkPng` meldet jeden anderen Chunk als `image-metadata`. Tests mit im Test erzeugten PNGs, die `tEXt`, `iTXt`, `zTXt`, `eXIf`, `tIME`, `iCCP`, APNG-Chunks und einen unbekannten Chunk enthalten; IDAT-Bytes nach dem Entfernen identisch. Die Prüfung läuft in `check` (CI), in `build` auf der Ausgabe (#77) und in `assemble-release.mjs` (#79).                                                                                                                                                                         | #77, #78, #79 |
| N-I13 (#75 neu) | **Sichtbarer Bildinhalt:** Benutzername/E-Mail in der Seitenleiste, andere Workflow-Namen, Firmennamen in Knoten, Zugangsdaten-Namen, Adressleiste, Taskleiste, Ausführungsdaten (A7).                                | mittel  | #81: Checkliste für Marc (nur Arbeitsfläche, Seitenleiste eingeklappt, keine Ausführungsdaten, Kontrolle jedes Bildes). #33: Marc bestätigt im Release-PR per Checkbox „jedes Bild angesehen“; zusätzlich öffnet der Security-Agent im Review jedes `screenshot.png` und listet den lesbaren Text im PR-Kommentar. Kein automatischer Nachweis möglich → Restrisiko. Ergänzt in #120: gilt für jedes `screenshot-sub-<name>.png` → U11.                                                                                                                                                                                                      | #33, #81      |
| N-I14 (#75 neu) | **Verknüpfung mit Marcs anderen GitHub-Inhalten** (A7): Links oder Namen in READMEs, Commit-Autor/-Nachricht, Tagger, Workflow-Datei und Einrichtungs-Commit, öffentliche Protokolle, Org-Profil und -Mitgliedschaft. | hoch    | #77: Trennungsprüfung `workshop-reference` (Groß-/Kleinschreibung egal) auf allen veröffentlichten Dateien: `VaerLebox`, `CC-Setup`/`cc-setup`, Name der Werkstatt-Org, `github.com`, Issue-/PR-Verweise wie `#33`; nie freigebbar (Test je Begriff, auch in `workflow.json`). #79 Teil 1: Autor und Committer `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>`, Tag ohne Tagger (lightweight) oder Tagger = Bot (Test). #79 Teil 2: keine `.github/` und keine Actions im öffentlichen Repo (P6, N-E4). #81: Org-Mitgliedschaft privat, Org-Profil ohne Link; nach dem Release Historie ohne Anmeldung prüfen. | #77, #79, #81 |

### Denial of Service (Ausfall)

| ID         | Bedrohung                                                                                                                      | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Issue                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| N-D1 (#75) | Riesige oder tief verschachtelte Antworten/Dateien bringen `pull`, `check`, `screenshot` oder den Veröffentlicher zum Absturz. | niedrig | Größenlimits 5 MB (`pull`) und 1 MB JSON (`check`) (besteht), Tiefenlimit (N-T4). Neu: Markdown ≤ 100 KB (#77); PNG ≤ 2 MB, Breite 1200–3840 px, Höhe ≤ 2400 px (#78); der PNG-Parser prüft jede Chunk-Länge gegen die verbleibenden Bytes, bevor er Speicher anlegt, und entpackt keine Bilddaten (Test mit Länge `0xFFFFFFFF`); Artefakt ≤ 20 MB, Bundle ≤ 25 MB (#79).                                                                                                                                                                                    | #29, #30, #36, #77–#79 |
| N-D2       | **Langsame reguläre Ausdrücke** (ReDoS) in `check` legen CI lahm.                                                              | niedrig | Neu in #36: Wachstumsprüfung statt fester Zeitgrenze (#181): gleich viel Arbeit auf einer um den Faktor 8 kürzeren und der vollen Eingabe (1 MB Zufallstext, adversariale Wiederholungen) wird verglichen, linear ergibt etwa 1, quadratisch etwa 8, Grenze 2,5; dazu eine großzügige Obergrenze (10 s) gegen „linear, aber extrem langsam“; Regel „keine verschachtelten Quantoren“ (z. B. `(a+)+`), im Review geprüft. Gilt auch für die Link-/HTML-Erkennung in `checkMarkdown` (#77, Test mit 100 KB, gemeinsame Hilfsfunktion `growth.test-helper.ts`). | #36, #77               |
| N-D3       | Agent erzeugt in n8n Endlosschleifen oder viele Workflows.                                                                     | niedrig | Nur `test_workflow` mit Testdaten; Marc kann den Nutzer sperren. Restrisiko akzeptiert.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | –                      |

### Elevation of Privilege (Rechteausweitung)

| ID             | Bedrohung                                                                                                                                                                                              | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Issue         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| N-E1           | Neue MCP-Werkzeuge späterer n8n-Versionen sind automatisch erlaubt.                                                                                                                                    | mittel  | Werkzeuge einzeln mit vollem Namen, ausdrückliche Sperren (besteht in #28).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | #28           |
| N-E2 (#75)     | **Schädliches HTML oder Links in Markdown** über Texte, die Agenten schreiben (früher: XSS auf der eigenen Seite, entfällt, weil GitHub rendert und bereinigt).                                        | niedrig | #77: HTML nur aus der Allowlist der ADR (Tags `img`, `p`, `br`, `a`, `picture`, `source`, `sub`, `sup`, `details`, `summary`; Attribute `src`, `srcset`, `href`, `alt`, `width`, `height`, `align`, `media`), alles andere → `markdown-html`. Link-Prüfung (N-I9) deckt **alle** Schreibweisen ab: Inline-Links und -Bilder, Referenz-Definitionen `[x]: url`, Autolinks `<https://…>`, nackte URLs, HTML-Attribute `href`/`src` und jeder Eintrag in `srcset` (Test je Schreibweise). Relative Ziele müssen eine Datei im Schaufenster treffen (kein `..`-Ausbruch, keine `.github/`, Test).                                                                              | #77           |
| N-E3           | Heruntergeladene Workflows schaden Besuchern (z. B. Code-Knoten schickt Daten an fremde Server).                                                                                                       | mittel  | Unbekannte Hosts sind Befunde (besteht in #36); Review. Restrisiko: Besucher führen fremden Code aus, das gilt für jedes Workflow-Portfolio.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | #36           |
| N-E4 (#75)     | Actions im Veröffentlicher haben zu viele Rechte, ungeprüfte Actions laufen, oder im öffentlichen Repo läuft ein eingeschleuster Workflow.                                                             | mittel  | #79 Teil 2: im öffentlichen Repo Actions abgeschaltet (Hilfsskript setzt es, Kontrolle `gh api repos/<org>/n8n-automation-portfolio/actions/permissions` → `"enabled": false`, in #81); im privaten `portfolio-publisher` `permissions: {}` oben, Rechte je Job, Actions per vollständigem SHA (Test über die Vorlage), Einstellung „SHA-Pinning erzwingen“ und „Actions dürfen keine PRs anlegen/freigeben“. Ersetzt den öffentlichen Workflow aus #32.                                                                                                                                                                                                                   | #32, #79      |
| N-E5           | Neue Abhängigkeiten im Paket bringen fremden Code in den Build des Schaufensters.                                                                                                                      | mittel  | Keine Laufzeit-Abhängigkeiten, Typwächter von Hand, `fetch` aus Node (besteht in #29). Build-Abhängigkeiten = die bestehenden des Monorepos, Lockfile, Dependabot. #77/#78: keine neue Abhängigkeit (PNG und Markdown in reinem Node).                                                                                                                                                                                                                                                                                                                                                                                                                                     | #29, #77, #78 |
| N-E6 (#75 neu) | **Deploy-Key mit Schreibrecht wird gestohlen oder missbraucht:** Workflow-Änderung im privaten Repo, kompromittierte Action im Push-Job, Schlüssel im Protokoll, Schlüssel bleibt auf Marcs PC liegen. | mittel  | #79 Teil 2: Schlüssel nur im Push-Schritt per `env:` (Test: `secrets.` kommt in der Vorlage genau einmal vor, im Job `push`); Push-Job nutzt außer `actions/download-artifact` (SHA) keine Action und keinen Cache (P1); Schlüssel nie ausgeben, Datei mit `umask 077` in `$RUNNER_TEMP`, Löschen in `if: always()` (P2); Hilfsskript erzeugt ed25519 in `mktemp -d`, löscht per `trap` auch bei Fehler, unterstützt `rotate` (alter Schlüssel wird entfernt); Kontrolle: genau ein Deploy-Key im öffentlichen Repo; im privaten Repo nur Marc mit Zugriff, Bot nicht; Ruleset-Bypass des Deploy-Keys nur für „Änderungen nur durch …“, nicht für Löschen/Force-Push (P9). | #79, #81      |

## WSL-Mirrored-Modus und Firewall

**Frage:** Muss Marc mit dem Mirrored-Modus eine Firewall-Einstellung setzen?

**Antwort: Ja, eine einmalige Einstellung, als Absicherung.** Microsoft nennt als Eigenschaft
des Modus „Connect to WSL directly from your LAN“ und beschreibt, wie man eingehende
Verbindungen **erlaubt** (`Set-NetFirewallHyperVVMSetting … -DefaultInboundAction Allow`). Der
Standardwert der Hyper-V-Firewall für WSL steht in der Doku nicht ausdrücklich
([WSL networking](https://learn.microsoft.com/en-us/windows/wsl/networking),
[Hyper-V Firewall](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/hyper-v-firewall)).
Statt sich darauf zu verlassen, setzt Marc ihn ausdrücklich auf „Block“:

```powershell
# PowerShell als Administrator
Set-NetFirewallHyperVVMSetting -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -DefaultInboundAction Block
Get-NetFirewallHyperVVMSetting -PolicyStore ActiveStore -Name '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}'
Get-NetFirewallHyperVRule -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}'
```

Erwartet: `Enabled : True`, `DefaultInboundAction : Block`, `LoopbackEnabled : True`; die
Regel-Liste enthält keine Regel mit `Direction Inbound` und `Action Allow`. `LoopbackEnabled`
sorgt dafür, dass Windows und WSL weiter über `127.0.0.1` miteinander sprechen (Dashboard,
n8n, OAuth-Rückruf). In `.wslconfig` zusätzlich `firewall=true` eintragen (Standard, aber
ausdrücklich).

**Zweite Linie:** Jeder Dienst in WSL bindet an `127.0.0.1`, nie an `0.0.0.0`/`::` (Dashboard:
#10/#12 bestehen). Das Portfolio startet seit ADR 0005 keinen Server mehr. Damit ist auch ein
später versehentlich geöffneter Firewall-Weg wirkungslos.

**Nebenwirkung, die bleibt:** Im Mirrored-Modus erreichen die Agenten **alle** Dienste, die auf
Windows an `127.0.0.1` lauschen (nicht nur n8n). Heute ist das nur n8n; bei neuen lokalen
Windows-Diensten mit Bedeutung (z. B. ein lokales KI-Modell mit Verwaltungs-API) neu bewerten.

## Bewertung: Vertrauenskette der Veröffentlichung

### Ausgangslage (#32)

Bot-Code erreicht `main` über einen normalen PR (Auto-Merge nach grünen Prüfungen, **ohne**
Marc). Marc sieht beim Klick auf „Run workflow“ nicht, ob sich etwas geändert hat. Die vier
Ergänzungen aus #32 bleiben gültig: (1) CODEOWNERS für `/apps/n8n-portfolio/publish/`, (2) eine
Datei mit nur `node:`-Modulen, Start am exakten SHA ohne `pnpm`/`npm`, (3) Artefakt nur als Daten
mit Datei-Allowlist (jetzt `.md`, `.json`, `.png`, `LICENSE` statt HTML/CSS/SVG, siehe N-T7),
(4) getrennte Rulesets (Löschen/Force-Push für alle gesperrt, Bypass nur für „Änderungen nur
durch …“).

### Variante B (E5, entschieden): Reicht die Übergabe per Git-Bundle?

**Lage:** Der Job `assemble` führt CC-Setup-Code aus (geschützt durch CODEOWNERS), hat aber
**keinen** Schreibzugang. Er übergibt ein Git-Bundle an den Job `push`, der den Deploy-Key hält
und keinen Code aus CC-Setup ausführt. Das ist strenger als heute, weil der Schlüssel nie in
einem Prozess liegt, den CC-Setup-Code steuert.

**Lücke ohne Zusatzprüfungen:** Ein Bundle ist beliebiger Git-Inhalt. „Release-Commit ist ein
direktes Kind von `main`“ sagt nichts über den **Inhalt** des Commits: Er könnte
`.github/workflows/`-Dateien, Symlinks, Submodule, ausführbare Dateien, fremde Autoren oder
mehrere Commits mitbringen. Ein Deploy-Key mit Schreibrecht darf laut GitHub-Doku dieselben
Push-Aktionen wie ein Admin ausführen
([Managing deploy keys](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys));
dass er Workflow-Dateien pushen kann, nehmen wir daher an. Ein kompromittierter Build-Schritt
(A5) oder ein Fehler im Commit-Skript würde ohne die folgenden Prüfungen bis ins öffentliche
Repo durchschlagen. Außerdem: Umgebungen mit Pflicht-Freigabe („required reviewers“) und
Umgebungs-Secrets gibt es für private Repos im Free-Plan nicht
([Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments));
das Secret ist also ein normales Repo-Secret, jeder Workflow im privaten Repo könnte es lesen.

**Ergebnis: Mit diesen Kriterien reicht es** (alle in #79 Teil 2; die Vorlage liegt unter
`.github/showcase/`, ein Test liest sie als YAML bzw. Text und prüft P1, P2, P8 und die
SHA-Pins; P3–P7 prüft ein Shell-Test mit einem lokal erzeugten Bare-Repo und Bundles):

- **P1** Job `push`: kein Checkout von CC-Setup, kein Aufruf von `node`, `npm`, `pnpm`, `npx`,
  kein Cache; einzige Action ist `actions/download-artifact` per SHA. Job `assemble`: kein
  Secret, `persist-credentials: false`, öffentliches Repo anonym per HTTPS geholt.
- **P2** Das Secret kommt nur im Push-Schritt per `env:` vor; Schlüsseldatei mit `umask 077`
  unter `$RUNNER_TEMP`, nie ausgegeben, kein `set -x`; Aufräum-Schritt mit `if: always()`.
- **P3** Öffentliches Repo frisch und ohne Arbeitskopie klonen (`--bare` oder `--no-checkout`);
  Bundle-Datei ≤ 25 MB vor `git bundle verify`; Bundle-Inhalt nur in eine Hilfs-Referenz holen
  (z. B. `refs/release/candidate`), nie auschecken (damit wirken weder Hooks noch
  `.gitattributes`-Filter aus dem Bundle).
- **P4** Genau ein neuer Commit: Eltern = aktueller `main` des öffentlichen Repos; beim ersten
  Release (leeres Repo) ein Commit ohne Eltern. Mehr Commits, Merge-Commits oder anderer Elternteil
  → Abbruch.
- **P5** Commit-Nachricht exakt `release: v$VERSION` (Version aus der geprüften Eingabe, per
  `env:`), Autor und Committer exakt der Bot (Name und E-Mail).
- **P6** Baum-Prüfung mit `git ls-tree -r --full-tree`: nur Modus `100644` (keine Symlinks
  `120000`, Submodule `160000`, ausführbaren Dateien `100755`); jeder Pfad passt auf
  `^(README\.md|LICENSE|CHANGELOG\.md|workflows/[a-z0-9-]+/(workflow\.json|README\.md|screenshot\.png|sub-[a-z0-9-]+\.json|screenshot-sub-[a-z0-9-]+\.png))$`
  (Unter-Workflows seit ADR 0006, U8);
  damit ist `.github/` ausgeschlossen.
- **P7** Abbruch, wenn Tag `v$VERSION` im öffentlichen Repo existiert (`git ls-remote --tags`);
  der Tag wird im Push-Job selbst als Lightweight-Tag auf den geprüften Commit gesetzt, nicht aus
  dem Bundle übernommen.
- **P8** Push von `refs/release/candidate:refs/heads/main` und dem Tag ohne `--force` und ohne
  `+`-Refspec; SSH mit fest hinterlegtem GitHub-Host-Schlüssel (`StrictHostKeyChecking=yes`).
- **P9** Rulesets im öffentlichen Repo: Löschen und Force-Push von `main` und `v*` für **alle**
  gesperrt, auch für den Deploy-Key (eigenes Ruleset ohne Bypass); Bypass `DeployKey` und Marc nur
  im Ruleset „Änderungen nur durch …“; kein Eintrag `Integration 15368`. Ein gestohlener Schlüssel
  kann so nichts löschen oder umschreiben, nur neue Commits anhängen.
- **P10** Das private Repo enthält nur diesen Workflow; nur Marc hat Zugriff (Kontrolle
  `gh api repos/<org>/portfolio-publisher/collaborators` in #81); Änderungen an der Vorlage in
  CC-Setup brauchen Marcs Freigabe (CODEOWNERS für `.github/`), Marc überträgt sie von Hand.

**Schlimmster Fall trotz allem:** Falsche Inhalte erscheinen im Schaufenster, oder der Schlüssel
wird gestohlen. Marc löscht den Deploy-Key im öffentlichen Repo (wirkt sofort), stellt das Repo
bei Bedarf auf privat und veröffentlicht einen korrigierten Release; Force-Push ist gesperrt, die
Historie bleibt nachvollziehbar. Das Schaufenster enthält keine Geheimnisse.

### Variante A (verworfen)

Veröffentlichen per `GITHUB_TOKEN` direkt im öffentlichen Repo (Weg aus #32) ist mit E5 = B
verworfen: Workflow-Datei, Marcs Einrichtungs-Commit und Actions-Protokolle wären öffentlich und
würden zu CC-Setup führen (N-I14). Der Workflow aus #32 wird durch die Vorlage für
`portfolio-publisher` ersetzt (#79 Teil 2).

## Ergänzung ADR 0006: Unter-Workflows (#120)

Neu veröffentlicht: `workflows/<slug>/sub-<name>.json` (per `pull --sub`) und
`screenshot-sub-<name>.png` (per `screenshot --sub`); `meta.subWorkflows` (nicht veröffentlicht,
aber in CC-Setup öffentlich). Neue Angriffsflächen: Execute-/Tool-Workflow-Knoten, Argument
`--sub`, erweiterte Pfad-Allowlist an drei Stellen. Kennungen U1–U11 stehen als Kommentar in
#121 (U1–U7, U11) und #122 (U8–U10).

| ID               | Bedrohung                                                                                                                                                                                                                                                   | Schwere | Gegenmaßnahme |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------- |
| N-I1 (#120)      | **Eingebettetes Workflow-JSON** (`source: parameter`/`workflowJson`, `localFile`/`workflowPath`, `url`/`workflowUrl`) ist nur Text: Zugangsdaten-Verweise, `pinData`, IDs darin umgehen den strukturellen Bereiniger.                                       | hoch    | U1            |
| N-I15 (#120 neu) | **Interne n8n-Kennungen im Export:** `workflowId` (auch als Ausdruck), `cachedResultUrl` `/workflow/<id>`, `settings.errorWorkflow`/`callerIds`, IDs in Notizen, Code und README. Verknüpfen Schaufenster und Werkstatt (A7), CC-Setup ist öffentlich (A4). | mittel  | U2–U5         |
| N-E3 (#120)      | Unter-Workflow mit Webhook-/Schedule-Trigger oder dynamischem `workflowId` öffnet beim Importierenden einen Zugang von außen oder ruft beliebige Workflows auf.                                                                                             | mittel  | U2, U4        |
| N-T9 (#120)      | `--sub <name>` mit `../`, Symlink als Ziel oder Überschreiben fremder `meta.json`-Einträge.                                                                                                                                                                 | mittel  | U6            |
| N-T5 (#120)      | Ausnahme in `allowedValues` wirkt auf die falsche Datei oder gibt eine interne ID frei.                                                                                                                                                                     | mittel  | U3, U7        |
| N-T7 (#120)      | Erweiterte Pfad-Allowlist weicht zwischen den drei Stellen ab oder ist lockerer als nötig; Marc lockert die private Kopie beim Nachziehen zu weit.                                                                                                          | hoch    | U8–U10        |
| N-I13 (#120)     | Zusätzliche Bilder: Unter-Workflow-Screenshot zeigt Projekt-/Ordnernamen oder die offene Auswahlliste des Execute-Knotens mit fremden Workflow-Namen.                                                                                                       | mittel  | U11           |

**Akzeptanzkriterien (je Kriterium mindestens ein Test):**

- **U1 (#121)** Jeder Knoten in jeder veröffentlichten JSON mit `parameters.source` ≠ `database`
  (auch unbekannte Werte) oder einem Schlüssel `workflowJson`, `workflowPath`, `workflowUrl` →
  `workflow-reference`. Der Bereiniger parst und repariert eingebettetes JSON nicht; `pull`
  schreibt dann nicht. Tests: je Quelle/Feld, `source: "foo"`, `workflowJson` mit `credentials`
  und `pinData`.
- **U2 (#121)** Prüfung **nach Schlüssel, nicht nur nach Knotentyp:** jeder Schlüssel
  `workflowId` in `parameters` irgendeines Knotens (auch `n8n-nodes-base.n8n`, unbekannte Typen)
  ist `""` oder `{ __rl: true, mode: "list", value: "", cachedResultName }`, sonst
  `workflow-reference`; Ausdrücke (`={{…}}`) und `mode` `id`/`url` ebenfalls. Bereiniger leert
  nur bei `executeWorkflow`/`toolWorkflow` und entfernt `cachedResultUrl`. Tests: Version 1
  (Text), ab 1.1 je `mode`, `toolWorkflow`, `n8n`-Knoten, Ausdruck.
- **U3 (#121)** Textregel `workflow-reference` auf Rohtext und geparsten Strings **aller** von
  `check` gelesenen Dateien, auch `meta.json` und `portfolio.json`: `/workflow/<id>` und
  `/api/v1/(workflows|credentials|executions)/<id>`, `<id>` = `[A-Za-z0-9]{8,}` mit mindestens
  einer Ziffer oder einem Großbuchstaben (sonst Fehlalarm bei Doku-Pfaden wie
  `/workflow/templates`, der nicht freigebbar wäre). Nie per `allowedValues` freigebbar, Wert im
  Befund maskiert (N-I8). Tests: Sticky Note, `jsCode`, README-Codeblock, HTML-Kommentar,
  `allowedValues`-Eintrag; Negativtest mit kleingeschriebenem Doku-Pfad.
- **U4 (#121)** Unter-Workflow: genau ein `n8n-nodes-base.executeWorkflowTrigger`, kein Knoten
  mit Typ auf `Trigger` (Groß-/Kleinschreibung egal) oder `n8n-nodes-base.webhook` → sonst
  `inconsistent`. `settings` enthält nach dem Bereinigen nur `executionOrder` (Test mit
  `errorWorkflow`, `callerPolicy`, `callerIds`).
- **U5 (#121)** `sub-*.json` läuft durch dieselbe Funktion `sanitizeWorkflow`/`checkWorkflow` wie
  `workflow.json` (kein zweiter Code-Pfad). Test: Zugangsdaten-ID und -Name, `pinData`, `id`,
  `versionId`, `meta.instanceId`, Instanz-Host (`http://localhost:5678/…`, `*.app.n8n.cloud`)
  fehlen bzw. ergeben Befunde; `cachedResultName` durchläuft alle Textregeln inkl.
  `workshop-reference`.
- **U6 (#121)** `--sub` und `meta.subWorkflows[].name`: Slug-Regex und ≤ 40 Zeichen **vor**
  jeder Anfrage und jedem Dateizugriff; Ziel nur `workflows/<slug>/sub-<name>.json` bzw.
  `screenshot-sub-<name>.png`, aufgelöster Pfad liegt im Slug-Ordner; vorhandenes Ziel als
  Symlink → Abbruch ohne Folgen (`lstat`); `meta.json` wird nur nach bestandener Prüfung
  geschrieben, nur der eigene Eintrag ändert sich. `check` liest `sub-*`-Dateien mit derselben
  Symlink-Sperre. Tests: `../x`, leer, `X`, 41 Zeichen, dritter Eintrag, Symlink.
- **U7 (#121)** `allowedValues` mit Präfix `sub-<name>.json:` gilt nur für diese Datei und nur,
  wenn `<name>` in `meta.subWorkflows` steht; ohne Präfix nur für `workflow.json` (Test in beide
  Richtungen).
- **U8 (#122)** Ein Test prüft `src/showcase.ts`, `publish/assemble-release.mjs` und die Vorlage
  (P6) mit derselben Liste: zulässig `sub-x.json`, `screenshot-sub-x.png`; abgelehnt `sub-.json`,
  `sub-a/b.json`, `Sub-x.json`, `screenshot-sub-x.PNG`, `sub-x.json.png`, `.sub-x.json`,
  `workflows/../sub-x.json`, Pfad mit Zeilenumbruch.
- **U9 (#122)** Sicherer Fehlerfall: Shell-Test mit der **alten** P6-Regel und einem Bundle mit
  `sub-x.json` → Push-Job bricht vor jedem Push ab, keine Referenz im Ziel-Repo geändert. Die
  PR-Beschreibung nennt die exakte neue Zeile; Marc übernimmt sie unverändert (Kontrolle per
  Vergleich in #123), keine eigene Lockerung wie `[^/]+`.
- **U10 (#122)** Chunk-Allowlist und Modus `100644` gelten in `assemble` für jedes `.png`, auch
  `screenshot-sub-*.png` (Test mit `tEXt`-Chunk → Abbruch).
- **U11 (#121, Marcs Schritt in #123)** Checkliste aus #81 gilt für jedes Unter-Workflow-Bild,
  zusätzlich: Auswahlliste des Execute-Knotens geschlossen. Paket-README nennt das; der
  Security-Agent listet im Review den lesbaren Text jedes `screenshot-sub-*.png`.

Größen (N-D1): Grenzen bleiben (PNG ≤ 2 MB, JSON ≤ 1 MB, Artefakt ≤ 20 MB, Bundle ≤ 25 MB). Bei
4 Slugs mit je 2 Unter-Workflows kann das Artefakt die 20 MB überschreiten; dann bricht der
Release ab (sicher). Grenzen nur mit Änderung dieses Modells anheben.

## Restrisiken (in einfachen Worten, für Marc)

- **Die Prüfung kann nicht alles erkennen.** Ein Firmenname, ein Ortsname oder ein interner
  Projektname in einem Text sieht für ein Programm harmlos aus. Vor dem ersten Release schaust du
  dir die README-Vorschau und jeden Screenshot einmal selbst an (#33).
- **Was auf einem Bild zu sehen ist, prüft kein Programm.** Die Checkliste in #81 und dein Blick
  auf jedes Bild sind hier die einzige Sicherung.
- **CC-Setup ist öffentlich und nennt den Namen der Schaufenster-Org** (Doku, Skripte, Historie).
  Wer gezielt danach sucht, findet CC-Setup. Vom Schaufenster aus führt aber kein Link dorthin.
- **Was gepusht ist, ist öffentlich.** Rutscht doch ein Schlüssel durch, muss er beim Anbieter
  ungültig gemacht werden; Löschen aus GitHub reicht nicht. Im schlimmsten Fall nimmst du den
  Release-Commit mit einem neuen Release zurück oder stellst das Schaufenster auf privat.
- **Der Schreibschlüssel (Deploy-Key) ist dauerhaft gültig,** bis er ausgetauscht wird. Er kann
  aber nur neue Commits im Schaufenster anhängen, nichts löschen; Austausch per Hilfsskript.
- **n8n führt auf deinem Windows-PC Code aus,** den Agenten bauen. Die eingebauten Sperren von
  n8n und regelmäßige Updates halten das klein, aber n8n hatte in der Vergangenheit schwere
  Sicherheitslücken. Deshalb: n8n aktuell halten, Agenten-Nutzer nur mit Testzugängen.
- **Agenten (und damit der KI-Anbieter) sehen die Workflows des Agenten-Nutzers.** Deshalb
  dürfen dort keine echten Zugangsdaten oder echten Kundendaten liegen.
- **Besucher, die einen Workflow importieren, führen fremden Code aus.** Das ist bei jedem
  Workflow-Portfolio so; die Prüfung auf unbekannte Server mindert es.

## Prüfung im Review

Der Security-Agent prüft jeden PR zu #29–#33, #36, #77–#79, #121 und #122 (sowie den Release-PR von #33)
gegen die Kennungen oben. Ein PR, der eine als „hoch“ eingestufte Gegenmaßnahme seines Issues
nicht umsetzt oder nicht testet, ist blockierend. Das gilt seit Marcs Entscheidung E5 = B
(2026-12-10) auch für P1–P10 und N-E6, seit #120 auch für U1–U10.

> Restrisiko (N-I2, Google-IDs, #87): Community- und LangChain-Google-Nodes sind nicht in der Node-Typ-Liste; dort greifen nur die allgemeinen Text-/Entropie-Scans und die Google-Pfadmuster (`/spreadsheets/`, `/document/d/`, `/files/`, `/folders/`).
