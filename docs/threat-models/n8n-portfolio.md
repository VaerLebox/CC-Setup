# Bedrohungsmodell: n8n-Portfolio (Werkstatt, Export, Schaufenster)

- Stand: 2026-12-09
- Issue: #25 (Teil von #24)
- Grundlage: ADR `docs/adr/0004-n8n-portfolio.md` mit Marcs Entscheidungen E2 (WSL im
  Mirrored-Modus), E3 (nur statische Bilder), E4 (Veröffentlichen per Pull aus dem
  Schaufenster-Repo); Identität und Organisationen: ADR 0003 und
  [github-identity.md](github-identity.md)
- Methode: STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service,
  Elevation of Privilege)

## Kurzfassung (für Marc)

Das Portfolio zeigt deine n8n-Workflows öffentlich. Die größten Risiken und was wir dagegen tun:

1. **Echte Schlüssel oder persönliche Daten landen öffentlich im Netz.** Schon CC-Setup ist
   öffentlich; alles, was ein Agent dorthin pusht, ist sofort sichtbar, auch in einem Branch.
   Dagegen: Ein Bereinigungs-Werkzeug behält nur bekannte, harmlose Felder („Allowlist“), eine
   strenge Prüfung bricht im Zweifel ab, und das gilt jetzt auch für Beschreibungstexte. Neu für
   dich: **Schlüssel aus der Bachelorarbeit vorher beim Anbieter ungültig machen** und
   gespeicherte Testdaten in den kopierten Workflows löschen.
2. **Agenten bauen in n8n etwas, das auf deinem Windows-PC Schaden anrichtet.** n8n läuft auf
   Windows mit deinen Rechten. Neuere n8n-Versionen sperren gefährliche Bausteine (z. B.
   „Execute Command“) von Haus aus. Dagegen: Diese Sperren nicht lockern, n8n aktuell halten,
   Agenten nur als eigener n8n-Nutzer mit Testzugängen.
3. **Dein PC wird im Heimnetz sichtbar.** Der Mirrored-Modus kann Programme in WSL für andere
   Geräte im WLAN erreichbar machen. Dagegen: ein einmaliger Firewall-Befehl, n8n nur auf
   `127.0.0.1`, alle Agenten-Dienste nur auf `127.0.0.1`.
4. **Die Veröffentlichung wird missbraucht** und zeigt fremde Inhalte unter deinem Namen.
   Dagegen: Nur du startest sie, nur geprüfter Code aus `main` läuft dabei, und das Skript, das
   ins Schaufenster schreibt, darf nur mit deiner Freigabe geändert werden (neu).

## Systemüberblick und Vertrauensgrenzen

```text
 Windows (Marcs Benutzer)                         | WSL2 (Mirrored-Modus)
                                                  |
 n8n (node.exe) an 127.0.0.1:5678 ---------------+--- Claude Code (Agenten)
   Nutzer Marc (Owner, echte Zugangsdaten)        |     MCP (OAuth als claude-agents)
   Nutzer claude-agents (Member, Testzugänge)     |     pull: API-Schlüssel nur lesen
   Code-Knoten laufen auf Windows (Task-Runner)   |       ~/.config/cc-setup/n8n.env (0600)
                                                  |       Rohdatei ~/.local/share/cc-setup/n8n-raw/
 Browser (Marc)                                   |     apps/n8n-portfolio/workflows/ (bereinigt)
                                                  |
 Heimnetz (Handy, Gäste) --X-- Hyper-V-Firewall --+
 -------------------------------------- Internet -------------------------------------------
 CC-Setup (öffentlich): PR → CI (check) → main → Tag portfolio-vX.Y.Z (unveränderlich)
 Schaufenster-Repo: Marc klickt "Run workflow"
   Job build   (contents: read):  CC-Setup am Tag, pnpm install, check, build, Artefakt
   Job publish (contents: write): Artefakt + Commit-Skript aus CC-Setup → ein Commit, Tag vX.Y.Z
 GitHub Pages → Besucher (Firmen)
```

Vertrauensgrenzen:

- **TB1 n8n ↔ Agenten:** MCP und API; n8n führt Code auf Windows aus, den Agenten bauen.
- **TB2 Rohdaten ↔ Repo:** Nur der Bereiniger darf Daten aus n8n ins Repo bringen.
- **TB3 Repo ↔ Öffentlichkeit:** Alles Gepushte und alle CI-Logs sind öffentlich.
- **TB4 CC-Setup ↔ Schaufenster:** Code aus CC-Setup läuft im Schaufenster mit Schreibrecht.
- **TB5 Schaufenster ↔ Besucher:** Seiten und Downloads laufen in fremden Browsern bzw. fremden
  n8n-Instanzen.
- **TB6 Heimnetz ↔ PC:** Andere Geräte im WLAN.

## Werte

| Wert                                                          | Warum schützenswert                                                                 |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Marcs n8n-Daten (echte Zugangsdaten, Workflows, Ausführungen) | Zugänge zu fremden Diensten (Kosten, Daten); dürfen den Agenten nie sichtbar werden |
| Inhalt der Prototypen aus der Bachelorarbeit                  | Kann Schlüssel, E-Mail-Adressen, Firmennamen und Testdaten enthalten                |
| Windows-PC (n8n läuft als Marc)                               | Code aus n8n-Workflows läuft dort                                                   |
| n8n-API-Schlüssel und MCP-Anmeldung                           | Zugriff auf die Workflows des Agenten-Nutzers                                       |
| Inhalt und Ruf des Schaufensters                              | Bewerbungen verlinken darauf; Besucher laden Workflows herunter und führen sie aus  |
| `CLAUDE_CODE_OAUTH_TOKEN`, Bot-Token                          | Siehe [github-identity.md](github-identity.md)                                      |

## Angreifer

| Angreifer                                     | Fähigkeiten                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **A1 Fehlgeleiteter Agent**                   | Fehler oder Prompt-Injection (auch über Texte in Workflows, Knoten-Beschreibungen, Webseiten); hat MCP, Bot-Token, Dateizugriff in WSL |
| **A2 Gerät im Heimnetz**                      | Netzwerkzugriff auf die IP des PCs                                                                                                     |
| **A3 Bösartige Webseite** in Marcs Browser    | Kann Anfragen an `127.0.0.1` auslösen (auch per DNS-Rebinding)                                                                         |
| **A4 Mitleser im Internet**                   | Liest Repo-Historie, Branches und CI-Logs von CC-Setup sowie das Schaufenster                                                          |
| **A5 Kompromittierte Abhängigkeit**           | Code in `node_modules` beim `pnpm install` (lokal, CI, Job `build` im Schaufenster)                                                    |
| **A6 Fremdes Programm mit OAuth-Anmeldelink** | Versucht, über eine eigene Rückruf-Adresse eine MCP-Anmeldung von Marc zu erschleichen                                                 |

## Angriffsflächen

1. n8n auf Windows: Web-Oberfläche, REST-API, MCP-Endpunkt `/mcp-server/http`, Webhooks.
2. MCP-Werkzeuge und die OAuth-Anmeldung (Rückruf-Adresse).
3. `pull`: Konfigurationsdatei, HTTP-Aufruf, Rohdatei, Bereiniger.
4. Prüfung `check` und die Ausnahmen `allowedValues`.
5. Alle Dateien, die veröffentlicht werden (`workflow.json`, `meta.json`, `portfolio.json`,
   `CHANGELOG.md`, erzeugtes HTML/SVG).
6. Veröffentlichungs-Workflow im Schaufenster, Tags, Rulesets, Artefakt.
7. Netzwerk: Mirrored-Modus, Bindeadressen, Hyper-V-Firewall.

## Bedrohungen und Gegenmaßnahmen

Schweregrad = Einschätzung **vor** den Gegenmaßnahmen. „besteht“ = schon Kriterium im Issue.
Die Kennungen stehen in den Issues unter „Sicherheits-Akzeptanzkriterien (aus #25)“.

### Spoofing (Vortäuschen)

| ID   | Bedrohung                                                                                                                                | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                  | Issue    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| N-S1 | **OAuth-Rückruf an fremde Adresse** (A6): Standard „jede URL“ erlaubt einem fremden Programm, sich per Anmeldelink MCP-Zugriff zu holen. | hoch    | „Only trusted URLs“ mit nur `http://localhost:33418/callback` (besteht in #27 B). Neu: Kontrolle, dass die Liste nur diese Adresse (ggf. zusätzlich `http://127.0.0.1:33418/callback`) enthält.                                                                                                                                          | #27      |
| N-S2 | MCP-Anmeldung versehentlich als **Marc** (Owner) statt `claude-agents`: Agenten sähen alle Workflows.                                    | hoch    | Anmeldung im privaten Fenster als `claude-agents` (besteht). Neu in #28: `mcp__n8n__search_projects` zeigt nur das persönliche Projekt von `claude-agents`; Ergebnis im PR dokumentiert.                                                                                                                                                 | #27, #28 |
| N-S3 | API-Schlüssel versehentlich als Owner oder mit zu vielen Rechten erzeugt.                                                                | mittel  | Erzeugung als `claude-agents` mit `workflow:read`/`workflow:list` (besteht). Neu in #30: manuelle Prüfung im PR: `GET /api/v1/credentials` und `POST /api/v1/workflows` mit dem Schlüssel → `403`; ein Workflow von Marc → `403`/`404`.                                                                                                  | #30      |
| N-S4 | **n8n im Heimnetz erreichbar** (A2): Anmeldeversuche, Webhooks, Lücken der Oberfläche.                                                   | hoch    | `N8N_LISTEN_ADDRESS=127.0.0.1` (besteht). Neu in #27 B: Kontrolle mit `Get-NetTCPConnection -LocalPort 5678 -State Listen \| Select-Object LocalAddress` zeigt nur `127.0.0.1` (sprachunabhängig, ohne Browser-Verbindungen); optional alte Windows-Firewall-Freigabe „Node.js JavaScript Runtime“ abschalten (zusätzliche Absicherung). | #27      |

### Tampering (Manipulation)

| ID   | Bedrohung                                                                                                                                                       | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Issue    |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| N-T1 | Agent ändert oder löscht Marcs echte Workflows.                                                                                                                 | hoch    | Eigener Nutzer `claude-agents` (Member), Freigabe pro Workflow, Werkzeug-Liste mit Sperren für Veröffentlichen/Archivieren (besteht in #27 B, #28).                                                                                                                                                                                                                                                                                                                                           | #27, #28 |
| N-T2 | Agent löst echte Aktionen aus (Mails, Kosten).                                                                                                                  | mittel  | Nur Testzugänge im Agenten-Nutzer, `execute_workflow` gesperrt (besteht).                                                                                                                                                                                                                                                                                                                                                                                                                     | #27, #28 |
| N-T3 | **Code-Ausführung auf Windows** über Knoten, die Agenten bauen und mit `test_workflow` starten (Execute Command, Datei-Knoten, Ausbruch aus dem Code-Knoten).   | hoch    | n8n 2.x sperrt Execute Command/LocalFileTrigger, Umgebungsvariablen im Code-Knoten und Dateizugriff außerhalb `~/.n8n-files` von Haus aus ([2.0 Breaking Changes](https://docs.n8n.io/2-0-breaking-changes)). Neu in #27 B: diese Sperren nicht lockern (keine Variablen `NODES_EXCLUDE`, `N8N_BLOCK_ENV_ACCESS_IN_NODE`, `N8N_RESTRICT_FILE_ACCESS_TO` setzen; Kontrolle per Befehl) und n8n monatlich aktualisieren. Neu in #33: n8n-Version vor der Veröffentlichung = aktuelles `stable`. | #27, #33 |
| N-T4 | Bösartige oder kaputte Rohdaten bringen den Bereiniger dazu, etwas durchzulassen (z. B. `__proto__`-Schlüssel, extreme Verschachtelung).                        | mittel  | Allowlist, Eingabe unverändert (besteht). Neu in #29: Schlüssel `__proto__`, `constructor`, `prototype` werden abgelehnt (Befund) oder nie übernommen; Verschachtelungstiefe begrenzt (z. B. 64), Test für beides.                                                                                                                                                                                                                                                                            | #29      |
| N-T5 | **Ausnahme für ein echtes Geheimnis:** Ein Agent trägt einen echten Schlüssel in `allowedValues` ein; der PR wird ohne Marc gemergt.                            | hoch    | Neu in #36: Befunde der Arten `secret-pattern` und `high-entropy` lassen sich **nicht** per `allowedValues` freigeben (Test). Für alle anderen Arten bleibt die Ausnahme mit Pfad, Wert und Begründung (besteht).                                                                                                                                                                                                                                                                             | #36      |
| N-T6 | Release-Tag zeigt auf ungeprüften Code (Tag verschoben, Tag auf Commit außerhalb von `main`).                                                                   | hoch    | Tag-Ruleset ohne Bypass für den Bot; Job `build` prüft „Tag-Commit ist Vorfahre von `main`“ (besteht in #32).                                                                                                                                                                                                                                                                                                                                                                                 | #32      |
| N-T7 | **Vertrauenskette der Veröffentlichung:** Das Commit-Skript aus CC-Setup läuft mit Schreibrecht im Schaufenster; Bot-Code erreicht es nach normalem Auto-Merge. | hoch    | Siehe Bewertung unten: CODEOWNERS für das Skript, nur `node:`-Module, Checkout am exakten SHA aus `build`, Artefakt nur als Daten mit Dateityp-Allowlist, getrennte Rulesets.                                                                                                                                                                                                                                                                                                                 | #32      |
| N-T8 | Eingabe `version` wird zur Befehlsinjektion.                                                                                                                    | mittel  | SemVer-Prüfung, Übergabe über `env:` (besteht in #32).                                                                                                                                                                                                                                                                                                                                                                                                                                        | #32      |

### Repudiation (Abstreiten)

| ID   | Bedrohung                                                | Schwere | Gegenmaßnahme (prüfbar)                                                                | Issue |
| ---- | -------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------- | ----- |
| N-R1 | Unklar, welcher Stand von CC-Setup veröffentlicht wurde. | niedrig | Quell-Commit in der Commit-Nachricht `release: vX.Y.Z`, Tag `vX.Y.Z` (besteht in #32). | #32   |

### Information Disclosure (Preisgabe)

| ID    | Bedrohung                                                                                                                                                                                                             | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                         | Issue         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| N-I1  | **Geheimnisse und persönliche Daten im Export** (Zugangsdaten-Verweise, Header, `pinData`, URLs, Code- und Notiz-Knoten).                                                                                             | hoch    | Allowlist-Bereiniger, fail-closed Prüfung, synthetische Testdaten (besteht in #29, #36).                                                                                                                                                                                        | #29, #36      |
| N-I2  | **Preisgabe über Begleittexte:** Agenten schreiben in `meta.json`, `portfolio.json` oder `CHANGELOG.md` Daten, die sie über MCP gesehen haben.                                                                        | hoch    | Neu in #36: `check` prüft auch alle Texte in `meta.json`, `portfolio.json` und `CHANGELOG.md` auf Geheimnis-Muster, E-Mail-Adressen, lokale Pfade, private URLs und IP-Adressen. Neu in #31: der Build prüft **alle** Ausgabedateien mit denselben Textregeln.                  | #31, #36      |
| N-I3  | **Öffentlich durch Pushen:** Ein Branch ist sofort öffentlich, auch wenn CI danach rot wird.                                                                                                                          | hoch    | `pull` schreibt nur nach bestandener Prüfung (besteht in #30); `check` läuft in `pnpm verify` (besteht). Neu in #36: README des Pakets beschreibt den Notfall „Geheimnis gepusht“: zuerst beim Anbieter widerrufen, dann Marc informieren; Löschen aus Git allein reicht nicht. | #36           |
| N-I4  | Rohdaten landen im Repo oder in einem synchronisierten Ordner.                                                                                                                                                        | hoch    | Rohdatei nur unter `~/.local/share/cc-setup/n8n-raw/` (besteht in #30), Lesesperre für Agenten (besteht in #28).                                                                                                                                                                | #28, #30      |
| N-I5  | API-Schlüssel gelangt in Logs, Fehlermeldungen oder das Repo.                                                                                                                                                         | mittel  | Datei außerhalb des Repos, `0600`, Lesesperre, Fehlermeldungen ohne Schlüssel (besteht). Wirkung begrenzt: Der Schlüssel liest nur Workflows des Agenten-Nutzers.                                                                                                               | #28, #30      |
| N-I6  | **Schlüssel geht über eine Weiterleitung an einen anderen Rechner:** `fetch` folgt Weiterleitungen und schickt eigene Header wie `X-N8N-API-KEY` mit.                                                                 | mittel  | Nur `http://127.0.0.1:<port>` (besteht). Neu in #30: `fetch` mit `redirect: 'error'`; Test: eine `302`-Antwort führt zum Abbruch ohne zweite Anfrage.                                                                                                                           | #30           |
| N-I7  | **Daten aus der Bachelorarbeit beim Agenten-Nutzer:** Die importierten Prototypen enthalten evtl. fest eingetragene Schlüssel und gespeicherte Testdaten; Agenten lesen sie per MCP (und damit auch der KI-Anbieter). | hoch    | Neu in #27 B: vor dem Import alle noch aktiven Schlüssel aus der Arbeit beim Anbieter widerrufen; nach dem Import in jedem kopierten Workflow gespeicherte Testdaten löschen („Unpin“). Neu in #33: die Prototypen enthalten keine personenbezogenen Daten (Bestätigung im PR). | #27, #33      |
| N-I8  | Befunde der Prüfung zeigen Geheimnisse im öffentlichen CI-Log.                                                                                                                                                        | hoch    | Maskierte Ausgabe mit Test (besteht in #36).                                                                                                                                                                                                                                    | #36           |
| N-I9  | Besucher der Seite werden an Dritte verraten (externe Schriften, Bilder, Vorschau).                                                                                                                                   | mittel  | Keine externen Inhalte, CSP `default-src 'self'` (besteht in #31, E3).                                                                                                                                                                                                          | #31           |
| N-I10 | **WSL-Dienste im Heimnetz** durch den Mirrored-Modus (A2).                                                                                                                                                            | hoch    | Neu in #27 B: Hyper-V-Firewall für WSL auf „eingehend blockieren“ (siehe unten). Regel „jeder Dienst in WSL bindet an `127.0.0.1`“: Dashboard (besteht in #10, #12); neu in #31: kein Vorschau-Server, oder er bindet fest an `127.0.0.1` (Test).                               | #10, #27, #31 |
| N-I11 | DNS-Rebinding (A3) gegen n8n auf `127.0.0.1`.                                                                                                                                                                         | niedrig | Die API braucht Sitzungs-Cookie oder Schlüssel; Cookie gehört zu `127.0.0.1`, nicht zur fremden Domain. Webhooks sind ohnehin ohne Anmeldung aufrufbar (unverändert gegenüber heute). Restrisiko akzeptiert.                                                                    | –             |

### Denial of Service (Ausfall)

| ID   | Bedrohung                                                                                   | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                            | Issue         |
| ---- | ------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| N-D1 | Riesige oder tief verschachtelte Antworten/Dateien bringen `pull` oder `check` zum Absturz. | niedrig | Größenlimits 5 MB (`pull`) und 1 MB (`check`) (besteht), Tiefenlimit (N-T4).                                                                       | #29, #30, #36 |
| N-D2 | **Langsame reguläre Ausdrücke** (ReDoS) in `check` legen CI lahm.                           | niedrig | Neu in #36: Test mit 1 MB Zufallstext läuft in unter 2 Sekunden durch; Regel „keine verschachtelten Quantoren“ (z. B. `(a+)+`), im Review geprüft. | #36           |
| N-D3 | Agent erzeugt in n8n Endlosschleifen oder viele Workflows.                                  | niedrig | Nur `test_workflow` mit Testdaten; Marc kann den Nutzer sperren. Restrisiko akzeptiert.                                                            | –             |

### Elevation of Privilege (Rechteausweitung)

| ID   | Bedrohung                                                                                        | Schwere | Gegenmaßnahme (prüfbar)                                                                                                                                                                                                                                                                                                 | Issue |
| ---- | ------------------------------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| N-E1 | Neue MCP-Werkzeuge späterer n8n-Versionen sind automatisch erlaubt.                              | mittel  | Werkzeuge einzeln mit vollem Namen, ausdrückliche Sperren (besteht in #28).                                                                                                                                                                                                                                             | #28   |
| N-E2 | **XSS auf der Portfolio-Seite** über Workflow-Namen, Notizen oder Beschreibungen.                | hoch    | Zentrale Escape-Funktion, kein JavaScript, SVG ohne Skripte und `foreignObject` (besteht in #31). Neu in #31: CSP zusätzlich `base-uri 'none'; form-action 'none'`; Test über die gesamte Ausgabe: kein `<script`, keine `on…=`-Attribute, keine `javascript:`-Adressen, keine absoluten URLs außer einer festen Liste. | #31   |
| N-E3 | Heruntergeladene Workflows schaden Besuchern (z. B. Code-Knoten schickt Daten an fremde Server). | mittel  | Unbekannte Hosts sind Befunde (besteht in #36); Review. Restrisiko: Besucher führen fremden Code aus, das gilt für jedes Workflow-Portfolio.                                                                                                                                                                            | #36   |
| N-E4 | Actions im Schaufenster haben zu viele Rechte oder ungeprüfte Actions laufen.                    | mittel  | `permissions: {}` oben, Rechte je Job, Actions per SHA (besteht in #32). Neu in #32: Org-/Repo-Einstellung „Actions müssen per vollständigem SHA fixiert sein“ und „GitHub Actions dürfen keine PRs anlegen/freigeben“ im Einstellungs-Skript und in der Klick-Anleitung.                                               | #32   |
| N-E5 | Neue Abhängigkeiten im Paket bringen fremden Code in den Build des Schaufensters.                | mittel  | Keine Laufzeit-Abhängigkeiten, Typwächter von Hand, `fetch` aus Node (besteht in #29). Build-Abhängigkeiten = die bestehenden des Monorepos, Lockfile, Dependabot.                                                                                                                                                      | #29   |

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
#10/#12 bestehen; Portfolio: #31 neu). Damit ist auch ein später versehentlich geöffneter
Firewall-Weg wirkungslos.

**Nebenwirkung, die bleibt:** Im Mirrored-Modus erreichen die Agenten **alle** Dienste, die auf
Windows an `127.0.0.1` lauschen (nicht nur n8n). Heute ist das nur n8n; bei neuen lokalen
Windows-Diensten mit Bedeutung (z. B. ein lokales KI-Modell mit Verwaltungs-API) neu bewerten.

## Bewertung: Vertrauenskette der Veröffentlichung (#32)

**Lage:** Der Job `publish` im Schaufenster hält einen `GITHUB_TOKEN` mit `contents: write` und
führt ein Node-Skript aus CC-Setup aus. Code, den der Bot schreibt, erreicht diesen Token, sobald
er über einen normalen PR (Auto-Merge nach grünen Prüfungen, **ohne** Marc) auf `main` liegt,
ein Tag gesetzt ist und Marc auf „Run workflow“ klickt. Was Marc beim Klick nicht sieht: ob das
Skript seit dem letzten Mal geändert wurde.

**Was die bestehenden Maßnahmen leisten:**

| Maßnahme                                          | Wirkung                                                                   | Reicht allein?                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------ |
| Tag muss auf `main` liegen und ist unveränderlich | Kein ungeprüfter Branch-Code                                              | Nein: `main` enthält auch Bot-Code ohne Marcs Freigabe |
| Nur Marc kann starten                             | Kein automatischer Lauf                                                   | Nein: Marc prüft keinen Code                           |
| Job `build` nur lesend                            | Fremde Abhängigkeiten (A5) bekommen keinen Schreib-Token                  | Ja, für A5 im Build                                    |
| Kein `pnpm install` in `publish`                  | Keine Abhängigkeiten mit Schreib-Token                                    | Ja, für A5 im Publish                                  |
| `GITHUB_TOKEN` darf keine Workflow-Dateien ändern | Keine dauerhafte Übernahme des Schaufensters                              | Ja                                                     |
| Code-Owner-Review für den Skript-Pfad             | In der ADR genannt, **in den Kriterien von #32 aber noch nicht verlangt** | Fehlt                                                  |

**Ergebnis: Mit vier Ergänzungen reicht es** (alle in #32 als Kriterien):

1. **CODEOWNERS** für das Commit-Skript (z. B. `/apps/n8n-portfolio/publish/` →
   `@VaerLebox`). Änderungen daran brauchen Marcs Freigabe wie Regeldateien.
2. Das Skript ist **eine Datei, nur `node:`-Module** (Test prüft die Importe). Der Job
   `publish` checkt CC-Setup am **exakten SHA** aus dem Job `build` aus und startet das Skript
   mit `node <pfad>`, ohne `pnpm`/`npm`.
3. Das **Artefakt ist nur Daten:** Das Skript kopiert nur reguläre Dateien mit erlaubter Endung
   (`.html`, `.css`, `.svg`, `.json`, `.md`, `LICENSE`, `.nojekyll`), lehnt Symlinks, Pfade mit
   `..` und Dateien unter `.github/` ab und prüft eine Gesamtgröße (z. B. 20 MB). HTML/SVG mit
   `<script` → Abbruch. So kann auch ein kompromittierter Build-Schritt (A5) kein Skript auf die
   Seite schmuggeln.
4. **Getrennte Rulesets im Schaufenster:** Löschen und Force-Push von `main` und `v*`-Tags sind
   für **alle** gesperrt (kein Bypass, auch nicht für GitHub Actions); nur die Regel „Änderungen
   nur durch …“ bekommt den Bypass für GitHub Actions und Marc. Grund: Ein Bypass gilt für alle
   Regeln eines Rulesets; in einem gemeinsamen Ruleset dürfte der Actions-Token sonst auch
   löschen und force-pushen.

**Verworfen:** Die Commit-Logik ganz in die Workflow-Datei verlegen (kein CC-Setup-Code mit
Schreib-Token). Das wäre etwas strenger, aber ungetestetes Shell-Skript in einer Datei, die Marc
von Hand kopiert; mit Punkt 1 erreicht das Node-Skript dieselbe Kontrolle (Marcs Freigabe) und
bleibt getestet.

**Schlimmster Fall trotz allem:** Falsche Inhalte erscheinen im Schaufenster. Marc kann den
Release-Commit per Browser zurücknehmen oder Pages abschalten; das Schaufenster enthält keine
Geheimnisse.

## Restrisiken (in einfachen Worten, für Marc)

- **Die Prüfung kann nicht alles erkennen.** Ein Firmenname, ein Ortsname oder ein interner
  Projektname in einem Text sieht für ein Programm harmlos aus. Vor dem ersten Release schaust du
  dir die erzeugte Seite einmal selbst an (#33).
- **Was gepusht ist, ist öffentlich.** Rutscht doch ein Schlüssel durch, muss er beim Anbieter
  ungültig gemacht werden; Löschen aus GitHub reicht nicht.
- **n8n führt auf deinem Windows-PC Code aus,** den Agenten bauen. Die eingebauten Sperren von
  n8n und regelmäßige Updates halten das klein, aber n8n hatte in der Vergangenheit schwere
  Sicherheitslücken. Deshalb: n8n aktuell halten, Agenten-Nutzer nur mit Testzugängen.
- **Agenten (und damit der KI-Anbieter) sehen die Workflows des Agenten-Nutzers.** Deshalb
  dürfen dort keine echten Zugangsdaten oder echten Kundendaten liegen.
- **Besucher, die einen Workflow importieren, führen fremden Code aus.** Das ist bei jedem
  Workflow-Portfolio so; die Prüfung auf unbekannte Server mindert es.

## Prüfung im Review

Der Security-Agent prüft jeden PR zu #29–#33 und #36 gegen die Kennungen oben. Ein PR, der eine
als „hoch“ eingestufte Gegenmaßnahme seines Issues nicht umsetzt oder nicht testet, ist
blockierend.
