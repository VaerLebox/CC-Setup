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

Keine Laufzeit-Abhängigkeiten. Die Testdaten in `fixtures/` sind vollständig synthetisch. Die
Prüfung (`check`) und die Kommandozeile folgen in Issue #36.
