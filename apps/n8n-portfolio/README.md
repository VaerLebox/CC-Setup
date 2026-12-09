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

Keine Laufzeit-Abhängigkeiten. Die Testdaten sind vollständig synthetisch.

## Ausnahmen (`allowedValues`)

In `meta.json` können einzelne Befunde freigegeben werden (JSON-Pfad, exakter Wert, Begründung).
Das geht nur für `email`, `private-url`, `unknown-host`, `local-path` und `ip-address`.
Geheimnis-Muster (`secret-pattern`) und hohe Entropie (`high-entropy`) lassen sich nie freigeben.
Eine Ausnahme, deren Pfad oder Wert nicht mehr existiert, ist selbst ein Befund.

## Notfall: Ein Geheimnis wurde gepusht

1. **Zuerst beim Anbieter widerrufen** (Schlüssel/Token ungültig machen bzw. neu erzeugen). Ein
   gepushter Branch ist sofort öffentlich; Löschen aus Git allein reicht nicht.
2. **Dann Marc informieren** (Moderator), damit er Branch, Pull Request und Verlauf bereinigt.
3. Erst danach den Inhalt entfernen und die Ursache beheben (Test oder Prüfregel ergänzen).
