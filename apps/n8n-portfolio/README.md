# @cc-setup/n8n-portfolio

Werkstatt für das n8n-Portfolio (siehe ADR 0004, Issue #24). Dieses Paket enthält bisher nur den
reinen Kern ohne Netzwerk und ohne Dateizugriff:

- `parsePortfolioManifest` / `parseWorkflowMeta`: prüfen `portfolio.json` (`version`, `workflows`
  mit höchstens 4 Slugs) und `meta.json` (`slug`, `requiredCredentials`, `origin`,
  `allowedValues`); Typ, Längen, Slug-Format, SemVer, keine unbekannten Felder.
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
- `checkPortfolio` / `pnpm --filter @cc-setup/n8n-portfolio check`: prüft das ganze Paket
  (siehe „Aufbau und Prüfungen“). Exit-Code 1 bei jedem Befund oder Fehler. Ein fehlender oder
  leerer Ordner `workflows/` ist in Ordnung. Die Prüfung läuft auch im Test
  `this repository passes the check` und damit in `pnpm verify` und CI.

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

- `screenshot` / `pnpm --filter @cc-setup/n8n-portfolio screenshot <slug> <datei.png>`: übernimmt
  ein Bild, das du in n8n aufgenommen hast. Der Ordner `workflows/<slug>/` muss existieren. Die
  Quelle muss eine normale Datei sein (kein Link, höchstens 2 MB). Der Befehl entfernt alle
  Metadaten-Chunks, prüft das Ergebnis und schreibt nur `workflows/<slug>/screenshot.png`. Die
  Bilddaten bleiben unverändert. Erlaubt sind nur `IHDR PLTE tRNS gAMA cHRM sRGB pHYs IDAT IEND`;
  alles andere (`tEXt`, `iTXt`, `zTXt`, `eXIf`, `tIME`, `iCCP`, Animations- und unbekannte
  Chunks) fällt weg. Ausgabe: Breite/Höhe, Dateigröße und die entfernten Chunk-Typen. Grenzen:
  Breite 1200–3840 px, Höhe höchstens 2400 px.

`pull` läuft unter Windows nicht nativ (Dateirechte `0600`/`0700` sind dort nicht verlässlich); bitte WSL oder Linux/macOS verwenden.

Keine Laufzeit-Abhängigkeiten. Die Testdaten sind vollständig synthetisch.

## Aufbau und Prüfungen (ADR 0005)

```
portfolio.json            # version, workflows (1–4 Slugs; 0 bis zum ersten Release)
CHANGELOG.md              # wird veröffentlicht
showcase/README.md        # Wurzel-README, von Hand, Englisch
showcase/LICENSE          # MIT
workflows/<slug>/workflow.json   # nur per `pull`
workflows/<slug>/meta.json       # Maschinendaten, wird nie veröffentlicht
workflows/<slug>/README.md       # von Hand, Englisch
workflows/<slug>/screenshot.png  # nur per `screenshot`-Befehl übernommen (Metadaten entfernt)
```

`check` meldet (maskiert, mit Datei und Zeile bzw. JSON-Pfad):

- `missing-file` / `unexpected-file`: ein Slug-Ordner oder `showcase/` hat eine Datei zu wenig oder
  zu viel (in Befunden heißt die Wurzel-README `showcase/README.md`).
- Textregeln auf **jeder** `.md`-Datei und `showcase/LICENSE`, auf dem Rohtext inklusive
  Code-Blöcken und HTML-Kommentaren (auch hinter Markdown-Escapes und HTML-Entities):
  Geheimnis-Muster, hohe Entropie, E-Mail außer `example.*`, lokale Pfade, private URLs, IPs.
  Größe höchstens 100 KB.
- `markdown-link`: Link- und Bild-Ziele. Relativ nur auf eine vorhandene Datei oder einen Ordner
  im Schaufenster (kein `..`-Ausbruch, kein `.github/`). Absolut nur `https://`; Links nur zu
  `n8n.io`/`docs.n8n.io`, Bilder nur relativ oder als statisches Badge
  `https://img.shields.io/badge/…`. Erfasst werden Inline-Links und -Bilder, Referenz-
  Definitionen, Autolinks, nackte URLs, HTML `href`/`src` und jeder Eintrag in `srcset`.
- `markdown-html`: HTML nur aus der Allowlist (Tags `img p br a picture source sub sup details
summary`, Attribute `src srcset href alt width height align media`); Kommentare sind erlaubt.
- `workshop-reference`: `VaerLebox`, `CC-Setup`/`cc-setup`, `github.com`, Issue-/PR-Verweise
  wie `#33` in jeder veröffentlichten Datei, auch in `workflow.json`. Nie freigebbar.
- `image-format` / `image-metadata` / `image-size`: jede `screenshot.png` wird noch einmal
  geprüft (ungültige PNG, falsche Prüfsumme, Daten nach `IEND`; nicht erlaubter Chunk;
  Pixel- oder Dateigrenzen), auch wenn jemand das Bild von Hand hineinkopiert hat. Was **auf**
  dem Bild zu sehen ist, prüft kein Programm.
- `inconsistent`: die Wurzel-README muss jeden Slug-Ordner und jedes `screenshot.png` verlinken
  und darf keinen anderen Slug nennen; jede Prototyp-README nennt jeden Eintrag aus
  `requiredCredentials` unter einer Überschrift `Required credentials`.

`workflow.json` wird als geparstes JSON geprüft (alle Strings und Schlüssel). Auf dem Rohtext
laufen dort nur die Trennungsprüfung, weil JSON-Escapes in Code-Knoten (`\\n`, `\\b`) sonst wie
UNC-Pfade aussehen würden.

## Ausnahmen (`allowedValues`)

In `meta.json` können einzelne Befunde freigegeben werden (Pfad, exakter Wert, Begründung).
Der Pfad ist ein JSON-Pfad in `workflow.json` oder `README.md:<zeile>` für die README desselben
Prototyps (nur diese Datei und diese Zeile; die ganze Zeile muss dem Wert entsprechen).
Das geht nur für `email`, `unknown-host`, `local-path` und `ip-address`.
Geheimnis-Muster (`secret-pattern`), hohe Entropie (`high-entropy`), private Adressen
(`private-url`: LAN, localhost, Tunnel, Heim- und DDNS-Hosts) und Trennungsverweise
(`workshop-reference`) lassen sich nie freigeben.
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

## Schaufenster zusammenstellen (`build`, `demo`)

- `pnpm --filter @cc-setup/n8n-portfolio build`: führt `check` aus, kopiert genau die
  veröffentlichten Dateien (`README.md`, `LICENSE`, `CHANGELOG.md` und je Prototyp
  `workflow.json`, `README.md`, `screenshot.png`) nach `dist/showcase/`, liest die Ausgabe von der
  Platte zurück und prüft sie noch einmal mit denselben Regeln. Bei jedem Befund bricht der Bau ab
  und die Ausgabe wird gelöscht. `meta.json` wird nie kopiert. Es wird nichts gerendert.
- `pnpm --filter @cc-setup/n8n-portfolio demo`: dasselbe mit den synthetischen Daten aus
  `fixtures/demo` (gleiche Ausgabe nach `dist/showcase/`).
