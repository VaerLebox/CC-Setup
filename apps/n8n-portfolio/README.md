# @cc-setup/n8n-portfolio

Werkstatt für das n8n-Portfolio (siehe ADR 0004, Issue #24). Dieses Paket enthält bisher nur den
reinen Kern ohne Netzwerk und ohne Dateizugriff:

- `parsePortfolioManifest` / `parseWorkflowMeta`: prüfen `portfolio.json` und `meta.json`
  (Typ, Längen, Slug-Format, SemVer, keine unbekannten Felder).
- `sanitizeWorkflow`: bereinigt einen rohen n8n-Export per Allowlist. Entfernt `pinData`, `meta`,
  `staticData`, `credentials` (die Typen werden gemeldet), `webhookId`, IDs und Zeitstempel,
  ersetzt E-Mail-Adressen und geheime Header-/Query-Werte durch Platzhalter. Schlüssel
  `__proto__`, `constructor`, `prototype` werden nie übernommen; die Verschachtelungstiefe ist
  auf 64 begrenzt.
- `workflowFilePath`: berechnet Zielpfade ausschließlich unterhalb von `workflows/<slug>/`.

- `checkWorkflow`: prüft einen bereinigten Workflow fail-closed (unbekannte Felder, Größe über
  1 MB, Geheimnis-Muster, hohe Entropie, E-Mail-Adressen außer `example.*`, private/lokale/
  Tunnel-URLs, unbekannte Hosts, lokale Pfade, IP-Adressen, auch `scheme://user:pass@`-Muster).
  Alle Strings werden gescannt, auch Code- und Notiz-Knoten. Befunde sind maskiert (erste
  4 Zeichen + Länge).
- `checkPortfolio` / `pnpm --filter @cc-setup/n8n-portfolio check`: prüft `portfolio.json`,
  `CHANGELOG.md` und jeden Ordner `workflows/<slug>/` (`workflow.json` + `meta.json`). Exit-Code 1
  bei jedem Befund oder Fehler. Ein fehlender oder leerer Ordner `workflows/` ist in Ordnung. Die
  Prüfung läuft auch im Test `this repository passes the check` und damit in `pnpm verify` und CI.

- `pull` / `pnpm --filter @cc-setup/n8n-portfolio pull <workflowId> <slug>`: holt einen Workflow
  über die lokale n8n-API (`GET /api/v1/workflows/{id}`), legt die Rohdatei unter
  `~/.local/share/cc-setup/n8n-raw/` ab (Ordner `0700`, Datei `0600`, nach 30 Tagen gelöscht),
  bereinigt und prüft. Nur ohne Befunde werden `workflows/<slug>/workflow.json` und `meta.json`
  geschrieben (eine vorhandene `meta.json` bleibt erhalten, nur `requiredCredentials` wird
  aktualisiert; sonst entsteht ein Gerüst zum Ausfüllen). Zugangsdaten stehen ausschließlich in
  `~/.config/cc-setup/n8n.env` (`N8N_URL=http://127.0.0.1:<port>`, `N8N_API_KEY=…`, Rechte
  `0600`, Format siehe `.env.example`). Keine Weiterleitungen, Timeout 15 s, Antwort höchstens
  5 MB, Fehlermeldungen ohne Schlüssel und ohne Antwortinhalt. Danach den Slug in
  `portfolio.json` eintragen.

`pull` läuft unter Windows nicht nativ (Dateirechte `0600`/`0700` sind dort nicht verlässlich); bitte WSL oder Linux/macOS verwenden.

Keine Laufzeit-Abhängigkeiten. Die Testdaten sind vollständig synthetisch.

## Ausnahmen (`allowedValues`)

In `meta.json` können einzelne Befunde freigegeben werden (JSON-Pfad, exakter Wert, Begründung).
Das geht nur für `email`, `unknown-host`, `local-path` und `ip-address`.
Geheimnis-Muster (`secret-pattern`), hohe Entropie (`high-entropy`) und private Adressen
(`private-url`: LAN, localhost, Tunnel, Heim- und DDNS-Hosts) lassen sich nie freigeben.
Eine Ausnahme gilt nur für einen String mit höchstens 300 Zeichen und genau einem Treffer.
Eine Ausnahme, deren Pfad oder Wert nicht mehr existiert, ist selbst ein Befund.

## Restrisiko

Die Prüfung ist ein Netz, kein Beweis. Nur das Review erkennt:

- kurze Passwörter und Tokens unter 32 Zeichen ohne bekanntes Präfix (z. B.
  `password = "Sommer2024!"`, `n8n_api_…`, kurze `rk_live_…`) in Code-Knoten und `jsonBody`,
- Hostnamen ohne Schema (`n8n.beispiel.de:5678/webhook`),
- Pfade mit `~/` und Windows-Pfade außerhalb von `Users` (`D:\Projekte\…`).

## Notfall: Ein Geheimnis wurde gepusht

1. **Zuerst beim Anbieter widerrufen** (Schlüssel/Token ungültig machen bzw. neu erzeugen). Ein
   gepushter Branch ist sofort öffentlich; Löschen aus Git allein reicht nicht.
2. **Dann Marc informieren** (Moderator), damit er Branch, Pull Request und Verlauf bereinigt.
3. Erst danach den Inhalt entfernen und die Ursache beheben (Test oder Prüfregel ergänzen).

## Schaufenster bauen (`build`, `demo`)

- `pnpm --filter @cc-setup/n8n-portfolio build`: prüft das echte Portfolio (Check aus #36) und
  schreibt die statische Seite nach `dist/showcase/`. Bei jedem Befund bricht der Bau ab. Die
  Ausgabe wird zusätzlich auf verbotene Konstrukte, fremde Adressen und Geheimnisse geprüft,
  auch auf dem Klartext hinter dem Escaping.
- `pnpm --filter @cc-setup/n8n-portfolio demo`: dasselbe mit den synthetischen Daten aus
  `fixtures/demo`, zum Ausprobieren (gleiche Ausgabe nach `dist/showcase/`).

Die Seite lädt keine Skripte; die Content-Security-Policy ist
`default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'`.
