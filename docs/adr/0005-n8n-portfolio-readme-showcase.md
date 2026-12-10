# 0005 – n8n-Portfolio: Schaufenster als README-Repo statt Webseite

- Status: angenommen (2026-12-10), alle Abschnitte; Entscheidung E5 (Abschnitt 6) = Variante B,
  von Marc am 2026-12-10 getroffen
- Datum: 2026-12-10
- Issue: #33 (Teil von #24)
- Ersetzt aus ADR 0004: §1 „Aufbau des Schaufensters“, §7 Darstellung, §8 Landing Page, §9
  Download-Format (teilweise), §10 Schritt 5 (Artefakt-Prüfung, Commit-Nachricht). Ändert ADR 0003
  §8 (Veröffentlichung über ein privates Repo, E5). Alles andere aus ADR 0003/0004 gilt weiter (Werkstatt, MCP-Zugang,
  API-Schlüssel, Netzwerk, Sanitizer, `check`, Tag-Ruleset, „Marc startet die Veröffentlichung“).

## Kurzfassung (für Marc)

- **Keine eigene Webseite mehr.** Das Schaufenster ist das öffentliche GitHub-Repo selbst, gestaltet
  wie ein gepflegtes GitHub-README (Vorbild: `dietrichgebert/ponytail`). Auf der Startseite eine
  kurze englische Einleitung und eine Tabelle mit 2–4 Prototypen (Vorschaubild, Problem, Technik).
- **Pro Prototyp ein Ordner** `workflows/<slug>/` mit `workflow.json` (wie bisher per `pull`),
  `screenshot.png` (echte n8n-Arbeitsfläche, von dir aufgenommen) und `README.md` (Problem,
  gezeigte Technik, Ablauf, Einrichtung, benötigte Zugangsdaten). Alles auf Englisch.
- **Die README-Texte werden von Hand geschrieben** und liegen in CC-Setup. Kein Generator, keine
  Vorlagen-Sprache. Die bestehende Prüfung (`check`) liest sie mit und schlägt Alarm bei
  Geheimnissen, E-Mail-Adressen, fremden Links oder Hinweisen auf deine anderen GitHub-Inhalte.
- **Bilder:** nur PNG, höchstens 2 MB, Metadaten (Kamera-/Programm-Infos, Zeitstempel, Texte im
  Bild-Header) werden beim Übernehmen automatisch entfernt und danach noch einmal geprüft. Was
  **auf** dem Bild zu sehen ist, kann kein Programm prüfen; dafür gibt es eine Checkliste für dich.
- **Wegfall:** HTML-Seite, selbst gezeichnete Diagramme, GitHub Pages, Content-Security-Policy.
- **Veröffentlichen (E5, deine Entscheidung vom 2026-12-10: Variante B):** Der
  „Veröffentlichen“-Knopf liegt in einem zweiten, **privaten** Repo derselben Org und schreibt mit
  einem Deploy-Key ins öffentliche Repo (Details in Abschnitt 6). So stehen im öffentlichen Repo
  nur saubere Release-Commits, und nichts zeigt auf dein Konto oder CC-Setup.

## Kontext

- Marc hat die erzeugte statische Seite (ADR 0004 §7/§8, Issue #31) abgelehnt: selbst gezeichnete
  Diagramme mit überlappenden Knoten, wirkt unprofessionell.
- Marcs Entscheidungen vom 2026-12-10 (endgültig): keine eigene Webseite; das öffentliche Repo
  `marc-schlueter-automation/n8n-automation-portfolio` ist das Schaufenster; Root-README mit
  Einleitung und Übersichtstabelle; je Prototyp `workflow.json`, `screenshot.png`, `README.md`;
  nur Englisch. Rollen: der n8n-Agent baut die Workflows, **Marc** ordnet die Knoten an und macht
  die Screenshots, der Moderator steuert Texte und Aufbau des Repos.
- Trennung: Besucher sollen **nur dieses Repo** sehen. Die öffentliche Historie soll nur saubere
  Release-Commits des automatischen Veröffentlichers enthalten, keine Arbeitshistorie und nichts,
  das auf Marcs andere GitHub-Inhalte verweist.
- Behalten: `pull` mit Sanitizer, Inhaltsprüfung auf Geheimnisse und personenbezogene Daten,
  Veröffentlichungs-Workflow mit Marcs Knopfdruck.
- Spätere Option (nicht jetzt): interaktive Seite mit der `<n8n-demo>`-Web-Component (siehe
  ADR 0004, E3).
- Stand (geprüft 2026-12-10): Die Schaufenster-Org bzw. das Repo ist von CC-Setup aus nicht
  abrufbar (`gh repo view` → nicht gefunden); #27 Teil C ist offen. Es gibt also noch **keine**
  öffentliche Historie, die bereinigt werden müsste.

## Recherche (geprüft am 2026-12-10)

- **README-Stil (ponytail):** Logo/Titel und Einzeiler oben, Badge-Zeile, große Bilder tragen den
  Inhalt, H2-Abschnitte mit Trennlinien, eine Tabelle, Code nur bei „Install“.
- **GitHub-Darstellung:** GitHub rendert Markdown serverseitig und bereinigt HTML (kein Skript,
  keine Event-Attribute); externe Bilder werden über GitHubs Bild-Proxy (camo) geladen, Besucher
  geben ihre IP also nicht an Dritte. Ein XSS-Risiko wie bei der eigenen Seite (N-E2) entfällt
  damit weitgehend; es bleiben Links und Bilder als Inhaltsrisiko.
- **n8n-Arbeitsfläche:** „Zoom to fit“ = Taste `1`, „Reset zoom“ = `0`, Zoom `+`/`-`; „Tidy up“
  über die Befehlsleiste `Ctrl+K` ([Keyboard shortcuts](https://docs.n8n.io/keyboard-shortcuts/)).
- **PNG-Metadaten:** PNG besteht aus Abschnitten („Chunks“) mit Prüfsumme. Bilddaten stehen in
  `IHDR`/`PLTE`/`IDAT`/`IEND`; Metadaten in `tEXt`, `iTXt`, `zTXt`, `eXIf`, `tIME`, `iCCP` u. a.
  Entfernen geht ohne Bildbibliothek: nur erlaubte Chunks unverändert übernehmen (die Prüfsummen
  bleiben gültig, Pixel ändern sich nicht).
- **Rulesets:** Deploy-Keys können als Bypass-Akteur eingetragen werden (`actor_type: DeployKey`,
  nur Modus `always`) ([REST: rules](https://docs.github.com/en/rest/repos/rules),
  [Terraform-Provider #2802](https://github.com/integrations/terraform-provider-github/issues/2802)).
- **Actions in privaten Repos einer Free-Org:** kostenloses Monatskontingent (laut aktueller Doku
  ein Guthaben für Rechenzeit, früher 2.000 Minuten); ein Veröffentlichungslauf dauert wenige
  Minuten. Standard-Ausgabenlimit 0 $, also keine Kosten
  ([GitHub's plans](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)).

## Entscheidung

### 1. Aufbau

Werkstatt (CC-Setup, `apps/n8n-portfolio/`):

```
portfolio.json            # nur noch: version, workflows (Reihenfolge der Slugs)
CHANGELOG.md              # ein Abschnitt pro Release (wird veröffentlicht)
showcase/
  README.md               # Root-README des Schaufensters, von Hand, Englisch
  LICENSE                 # MIT
workflows/<slug>/
  workflow.json           # NUR per pull (unverändert wie heute)
  meta.json               # nur noch Maschinendaten (siehe Schnittstellen)
  README.md               # von Hand, Englisch
  screenshot.png          # NUR per `screenshot`-Befehl übernommen (Metadaten entfernt)
```

Schaufenster (öffentlich, exakt die Ausgabe von `build` in `dist/showcase/`):

```
README.md  LICENSE  CHANGELOG.md
workflows/<slug>/workflow.json  README.md  screenshot.png
```

`meta.json` wird **nicht** veröffentlicht. Keine `.github/`, kein `.nojekyll`, keine HTML-, CSS-
oder SVG-Dateien.

### 2. README-Dateien: von Hand geschrieben, maschinell geprüft

- **Einfachste Lösung gewählt:** Markdown-Dateien liegen fertig in CC-Setup und werden 1:1
  kopiert. Kein Template-System, kein Generator. Gründe: nur 2–4 Prototypen, der Text ist das
  Produkt (Moderator steuert ihn), und jede generierte Zeile wäre Code, der getestet werden müsste.
- **Root-README** (Vorschlag für die Gliederung, Feinschliff durch den Moderator): Titel und
  Einzeiler, optional statische Badges, kurze Einleitung („who / what / why“), Tabelle
  `| Preview | Prototype | Problem | Technique |` mit verkleinertem Screenshot
  (`<img src="workflows/<slug>/screenshot.png" width="280" alt="…">`, verlinkt auf den Ordner),
  Abschnitt „How to import a workflow“, „License“.
- **Prototyp-README:** Titel, ein Satz Nutzen, großer Screenshot, Abschnitte `Problem`,
  `Technique shown`, `How it works` (nummerierte Schritte), `Setup`, `Required credentials`,
  `Import`.
- **Konsistenzprüfung** (Teil von `check`, Befund = Abbruch):
  - Jeder Slug aus `portfolio.json` hat einen Ordner mit genau den vier Dateien oben; keine
    anderen Dateien.
  - Die Root-README verlinkt jeden Slug-Ordner und jedes `screenshot.png` genau so, wie es im
    Schaufenster liegt; sie erwähnt keinen Slug, der nicht in `portfolio.json` steht.
  - Die Prototyp-README nennt jeden Typ aus `meta.json → requiredCredentials` im Abschnitt
    `Required credentials`.
- **Inhaltsprüfung jeder `.md`-Datei** (`README.md`, `CHANGELOG.md`, `showcase/README.md`):
  - Dieselben Textregeln wie bisher (Geheimnis-Muster, hohe Entropie, E-Mail außer `example.*`,
    lokale Pfade, private URLs, IP-Adressen); Größe ≤ 100 KB.
  - **Links und Bilder:** relative Ziele müssen auf eine Datei/einen Ordner **innerhalb** des
    Schaufensters zeigen (kein `..` nach oben, keine `.github/`). Absolute Ziele nur `https://`
    und nur Hosts einer kleinen Allowlist (`n8n.io`, `docs.n8n.io`; Bilder zusätzlich
    `img.shields.io/badge/…` für **statische** Badges). Kein `github.com`.
  - **Trennungsprüfung:** Befund bei Wörtern, die auf die Werkstatt zeigen: `VaerLebox`,
    `CC-Setup`/`cc-setup`, Name der Werkstatt-Org, Issue-/PR-Verweise wie `#33`.
  - **HTML nur aus einer Allowlist:** Tags `img`, `p`, `br`, `a`, `picture`, `source`, `sub`,
    `sup`, `details`, `summary`; Attribute `src`, `srcset`, `href`, `alt`, `width`, `height`,
    `align`, `media`. Alles andere (z. B. `<script>`, `<iframe>`, `style=`, `on…=`) ist ein Befund.
    Grund: GitHub bereinigt zwar selbst, die Allowlist hält aber auch die Werkstatt-Vorschau und
    spätere Kopien sauber und ist leicht zu testen.
  - Ausnahmen über `allowedValues` wie bisher, **nicht** für Geheimnis-Muster, hohe Entropie,
    private URLs und Trennungs-Befunde.

### 3. Screenshots

- **Wer:** Marc nimmt jedes Bild in n8n auf (echte Arbeitsfläche) und legt es unter
  `%USERPROFILE%\Desktop\n8n-portfolio-screenshots\<slug>.png` ab (Anleitung im Issue für Marc).
  Nicht im Ordner „Bilder“, weil der oft mit OneDrive synchronisiert wird.
- **Übernahme nur per Befehl:** `pnpm --filter @cc-setup/n8n-portfolio screenshot <slug> <datei>`
  liest die Datei, prüft sie und schreibt `workflows/<slug>/screenshot.png`. Kein Kopieren von
  Hand.
- **Format und Grenzen:** PNG (Signatur geprüft), Breite 1200–3840 px, Höhe ≤ 2400 px, Datei
  ≤ 2 MB, keine Animation (APNG-Chunks).
- **Metadaten entfernen (Allowlist):** Nur `IHDR`, `PLTE`, `tRNS`, `gAMA`, `cHRM`, `sRGB`,
  `pHYs`, `IDAT`, `IEND` werden übernommen; alles andere (u. a. `tEXt`, `iTXt`, `zTXt`, `eXIf`,
  `tIME`, `iCCP`, unbekannte Chunks) fällt weg. Ungültige Prüfsumme, Daten nach `IEND` oder
  fehlender Pflicht-Chunk → Abbruch. Keine neue Abhängigkeit (reines Node, Prüfsumme CRC-32 aus
  `node:zlib`).
- **Prüfung** (`check`, CI und `assemble`-Skript): dieselben Regeln noch einmal auf jeder
  `screenshot.png`; jeder nicht erlaubte Chunk ist ein Befund. So fällt auch ein von Hand
  kopiertes Bild auf.
- **Was auf dem Bild steht**, prüft niemand automatisch (z. B. Benutzername in der Seitenleiste,
  andere Workflow-Namen, Firmennamen in Knoten). Gegenmaßnahme: Checkliste für Marc, Ansicht nur
  der Arbeitsfläche, und Marc bestätigt im Release-PR, dass er jedes Bild angesehen hat.
- **Bild passt zur Datei:** Weil Marc beim Anordnen die Knotenpositionen ändert, wird nach den
  Screenshots jeder Workflow **erneut gepullt**. Reihenfolge: n8n-Agent fertig → Marc ordnet an
  und fotografiert → `pull` + `screenshot`.
- **Hell oder dunkel:** einheitlich **dunkles** n8n-Design (passt zum dunklen GitHub-Design; Marcs
  Entscheidung vom 2026-12-10, ersetzt die frühere Vorgabe "hell"). Ein Bild pro Prototyp statt
  zwei; in den READMEs zentriert mit fester Breite, damit es in beiden GitHub-Modi gut aussieht.

### 4. Was wegfällt

- `src/render-site.ts`, `src/render-svg.ts`, `src/escape.ts` (sofern nur dafür genutzt),
  `src/build-site.ts`, die Snapshot-Tests der Seite, das Demo-Ziel mit HTML-Ausgabe,
  CSP-Konstanten und `FORBIDDEN_MARKUP`-Listen für HTML/SVG (dadurch wird #68 hinfällig).
- GitHub Pages im Schaufenster (Einstellung, Doku, Einstellungs-Skript).
- `introEn`, `summaryDe`, `title` in `portfolio.json`; `title`, `summary`, `problem`,
  `solution`, `steps`, `setup` in `meta.json` (stehen jetzt in den READMEs).
- Die kurze deutsche Zusammenfassung (nur noch Englisch).

### 5. `build` wird zu „Schaufenster zusammenstellen“

- `build` führt `check` aus und kopiert dann genau die Dateien aus Abschnitt 1 nach
  `dist/showcase/` (Datei-Allowlist). Danach prüft es die Ausgabe noch einmal mit denselben Regeln
  (Markdown-, JSON-, PNG-Prüfung, Trennungsprüfung). Kein Rendern, kein Escaping mehr nötig.

### 6. Veröffentlichen und Historie (E5 = Variante B, Marc, 2026-12-10)

Ziel: öffentliche Historie = nur Commits `release: vX.Y.Z` von `github-actions[bot]`, nichts im
öffentlichen Repo, das auf Marcs Konto oder CC-Setup zeigt.

**Problem des bisherigen Wegs (Knopf im öffentlichen Repo, `GITHUB_TOKEN`):** Ein
`workflow_dispatch` muss im Standard-Branch des Repos liegen, in dem er läuft. Dadurch wären
öffentlich sichtbar: (1) Marcs Einrichtungs-Commit der Workflow-Datei, mit seinem Konto als Autor
(Profil → CC-Setup); (2) die Workflow-Datei mit `SOURCE_REPO: …/CC-Setup`; (3) die Protokolle
jedes Laufs im Actions-Tab (Checkout von CC-Setup, Quell-Commit); (4) der Quell-Commit in der
Commit-Nachricht. (2)–(4) lassen sich mildern, (1) nur durch einmaliges Umschreiben der Historie.

**Entscheidung (Variante B): eigenes privates Veröffentlichungs-Repo in der Schaufenster-Org.**

- Neues **privates** Repo `portfolio-publisher` in `marc-schlueter-automation`. Nur Marc ist
  Mitglied; der Bot nicht. Dort liegt der Workflow „Publish portfolio“; Marc startet ihn wie
  bisher per „Run workflow“ mit der Version.
- Das öffentliche Repo `n8n-automation-portfolio` wird **leer** angelegt, enthält **keine**
  `.github/`, Actions sind dort **abgeschaltet**. Erster Commit = `release: v1.0.0`.
- Schreibzugang: ein **Deploy-Key mit Schreibrecht nur für das öffentliche Repo**, als Secret im
  privaten Repo. Ein Hilfsskript erzeugt den Schlüssel, trägt ihn per `gh` ein und löscht die
  lokale Kopie (Marc tippt nur einen Befehl, kein Kopieren von Schlüsseln).
- Workflow in drei Jobs (Rechte je Job, Actions per SHA, keine Eingabe direkt in `run:`):
  1. `build` (`contents: read`, **kein** Secret): CC-Setup am Tag `portfolio-vX.Y.Z` auschecken,
     „Tag in `main`“ und Version prüfen, `pnpm install --frozen-lockfile`, `check`, `build`,
     Artefakt hochladen (unverändert gegenüber heute).
  2. `assemble` (**kein** Secret): Commit-Skript aus CC-Setup am exakten SHA (nur `node:`-Module,
     CODEOWNERS) prüft das Artefakt (Datei-Allowlist `.md`, `.json`, `.png`, `LICENSE`; PNG-Chunk-
     Allowlist; Größe), holt das öffentliche Repo **anonym** (öffentlich lesbar), macht genau einen
     Commit `release: vX.Y.Z` als `github-actions[bot]` und erzeugt daraus ein **Git-Bundle**
     (reine Daten) als Artefakt.
  3. `push` (Secret, **kein** Code aus CC-Setup, wenige Zeilen Shell im privaten Repo). Es gelten
     die Kriterien **P1–P10** aus dem Bedrohungsmodell (`docs/threat-models/n8n-portfolio.md`),
     u. a.: das Bundle wird wie fremde Daten behandelt und **nie ausgecheckt** (öffentliches Repo
     `--bare`/`--no-checkout` klonen, Bundle nur in eine Hilfs-Referenz holen; P3); genau ein neuer
     Commit mit Eltern = aktueller `main`, beim **ersten Release ein Commit ohne Eltern** (P4);
     Prüfung der **Dateiliste** per `git ls-tree` gegen eine feste Pfad-Allowlist, nur Modus
     `100644` (P6); Abbruch, wenn Tag `vX.Y.Z` existiert; der Tag wird **im Push-Job** gesetzt,
     nicht aus dem Bundle übernommen (P7); Push ohne Force (P8). Der Schlüssel liegt nur in diesem
     Schritt (P2).
- **Commit-Nachricht ohne Quell-Commit und ohne Repo-Namen.** Nachvollziehbarkeit (N-R1):
  Version `vX.Y.Z` ↔ unveränderlicher Tag `portfolio-vX.Y.Z` in CC-Setup; Quell-SHA steht im
  (privaten) Protokoll des Laufs.
- Rulesets im öffentlichen Repo: Löschen/Force-Push für alle gesperrt (wie heute);
  „Änderungen nur durch …“ mit Bypass nur für den Deploy-Key (`DeployKey`) und Marc. Der Eintrag
  für GitHub Actions (`Integration 15368`) entfällt.
- Vorteile: öffentliches Repo enthält nur Release-Commits und Inhalt; Protokolle sind privat;
  CC-Setup-Code kommt nie an den Schreibschlüssel (strenger als heute, wo das Commit-Skript den
  Token hält). Kosten 0 €.
- Nachteile: ein zweites Repo; ein **dauerhafter** Schlüssel statt eines Tokens, der nach dem Lauf
  verfällt. Wirkung begrenzt auf ein Repo ohne Geheimnisse; Ablauf zum Austauschen im Hilfsskript.

### 7. Restrisiken der Trennung

- CC-Setup ist öffentlich und nennt den Namen der Schaufenster-Org (Doku, Skripte, Historie). Wer
  gezielt nach dem Org-Namen sucht (GitHub-Codesuche), findet CC-Setup. Neue Dateien nennen den
  Namen nur noch, wo nötig (Hilfsskript-Aufruf); die Historie bleibt. Akzeptiert: vom Schaufenster
  aus führt kein Link dorthin.
- Die Org-Mitgliedschaft ist standardmäßig privat; Marc prüft, dass sie privat bleibt und das
  Org-Profil nicht auf sein persönliches Konto verlinkt (Checkliste im Issue für Marc).

## Schnittstellen (Vorschlag, im Paket `apps/n8n-portfolio`)

Nur dieses Paket nutzt die Typen, daher kein Umzug nach `packages/shared`.

```ts
/** portfolio.json */
export interface PortfolioManifest {
  /** SemVer, z. B. "1.0.0" */
  version: string;
  /** Slugs in Anzeigereihenfolge, 1–4 Einträge; jeder muss als Ordner existieren */
  workflows: string[];
}

/** workflows/<slug>/meta.json – nur Maschinendaten, wird nicht veröffentlicht */
export interface WorkflowMeta {
  slug: string;
  /** Vom Sanitizer gemeldete Zugangsdaten-Typen, z. B. "anthropicApi" */
  requiredCredentials: string[];
  origin: 'thesis' | 'new';
  /** Wie bisher; der Pfad darf jetzt auch auf "README.md:<zeile>" zeigen */
  allowedValues: AllowedValue[];
}

/** Neue Befund-Arten zusätzlich zu den bestehenden (FindingKind) */
export type ShowcaseFindingKind =
  | 'markdown-link' // Link/Bild-Ziel nicht erlaubt oder Datei fehlt
  | 'markdown-html' // HTML-Tag/-Attribut außerhalb der Allowlist
  | 'workshop-reference' // Verweis auf Werkstatt/Marcs Konto (nie freigebbar)
  | 'missing-file'
  | 'unexpected-file'
  | 'inconsistent' // Tabelle/Slugs/requiredCredentials passen nicht zusammen
  | 'image-format' // keine gültige PNG, Prüfsumme, Daten nach IEND, APNG
  | 'image-metadata' // nicht erlaubter Chunk
  | 'image-size'; // Datei- oder Pixelgrenzen

export interface PngInfo {
  width: number;
  height: number;
  /** Chunk-Typen in Dateireihenfolge */
  chunks: string[];
}

// Reine Funktionen (ohne Ein-/Ausgabe, vollständig getestet):
// readPngInfo(bytes: Uint8Array): PngInfo                     (wirft bei ungültiger PNG)
// stripPngMetadata(bytes: Uint8Array): Uint8Array             (Chunk-Allowlist, Pixel unverändert)
// checkPng(bytes: Uint8Array, path: string): Finding[]
// checkMarkdown(text: string, ctx: { path: string; files: ReadonlySet<string> }): Finding[]
// checkShowcaseConsistency(manifest, metas, readmes): Finding[]
// assembleShowcase(root: string): Map<string, Uint8Array>     (Pfad im Schaufenster → Inhalt)
```

Das Commit-Skript (`publish/assemble-release.mjs`) bleibt eine Datei mit nur `node:`-Modulen und
dupliziert die PNG-Chunk-Allowlist; ein Test vergleicht beide Listen.

## Alternativen

- **README aus `meta.json` erzeugen (Template):** einheitlich, aber Generator-Code plus Tests für
  2–4 Seiten, und der Moderator könnte den Text nicht frei gestalten. Verworfen.
- **Statischer Site-Generator / eigene Seite verbessern:** Marc will keine eigene Webseite.
  Verworfen.
- **Diagramme mit Mermaid statt Screenshot:** sieht nicht wie n8n aus, gleiches Problem wie das
  eigene SVG. Verworfen.
- **Screenshots automatisch (Playwright, `n8n-snap`):** Browser-Automatisierung, externe Dienste,
  neue Abhängigkeit; Marc ordnet die Knoten ohnehin von Hand. Verworfen.
- **Metadaten mit `exiftool`/`sharp` entfernen:** neue Abhängigkeit (native Binärdateien) für eine
  Aufgabe, die 60 Zeilen reines Node erledigen. Verworfen.
- **Bilder nur prüfen, nicht entfernen:** Marc müsste bei einem Befund selbst ein Werkzeug
  bedienen. Verworfen; entfernt wird beim Übernehmen, geprüft wird überall.
- **GitHub-App statt Deploy-Key (Variante B):** kurzlebige Tokens, aber mehr Einrichtung für Marc
  (App anlegen, installieren, privaten Schlüssel hinterlegen). Zurückgestellt; umkehrbar.
- **Variante A (bisheriger Weg, `GITHUB_TOKEN` im öffentlichen Repo) mit Milderung:**
  `SOURCE_REPO` als Repo-Variable statt im Dateitext, Quell-Commit nicht in der Commit-Nachricht,
  Protokolle nach jedem Lauf löschen. Sichtbar blieben trotzdem Marcs Einrichtungs-Commit (eigenes
  Konto) und die Workflow-Datei, Protokolle bis zum Löschen. Erfüllt Marcs Trennungsziel nicht.
  Verworfen (Marc, 2026-12-10).
- **Variante A mit einmaligem Umschreiben der Historie:** Force-Push trotz Ruleset nötig,
  fehleranfällig, Protokolle bleiben öffentlich. Verworfen.

## Folgen

- Paket `apps/n8n-portfolio` wird kleiner (Seite, SVG, Escaping entfallen), bekommt Markdown- und
  PNG-Prüfung und den Befehl `screenshot`. Keine neue Abhängigkeit.
- Geschützte Dateien betroffen: `.github/showcase/` (Workflow-Vorlage), `.github/rulesets/showcase/`,
  `/apps/n8n-portfolio/publish/` (CODEOWNERS) → Marcs Freigabe.
- `docs/einrichtung.md` §7 und `scripts/schaufenster-einstellungen.sh`: Pages entfällt;
  zusätzlich privates Repo, Deploy-Key, Actions im öffentlichen Repo aus.
- #27 Teil C wird durch das neue Issue für Marc ersetzt.
- #68 wird hinfällig (HTML-Sperrliste entfällt).
- Bedrohungsmodell `docs/threat-models/n8n-portfolio.md` muss angepasst werden (Security-Agent),
  siehe nächster Abschnitt.
- Draft-PR #70 bleibt bestehen und wird zum Release-PR von #33 (siehe Umsetzung).

## Betroffene Zeilen im Bedrohungsmodell (Anpassung durch den Security-Agenten)

| ID          | Änderung                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N-I2        | Begleittexte sind jetzt README-Dateien und `CHANGELOG.md`; Prüfung umfasst alle `.md` und die Ausgabe von `build` (statt HTML).                                                                                                       |
| N-I9        | Keine eigene Seite, keine CSP. Neu: Bilder nur relativ oder statische Badges (über GitHubs Bild-Proxy), Link-Allowlist.                                                                                                               |
| N-E2        | XSS auf eigener Seite entfällt (GitHub rendert und bereinigt). Ersetzen durch „HTML-/Link-Allowlist in Markdown“ oder auf niedrig herabstufen.                                                                                        |
| N-I10       | Teil „#31: kein Vorschau-Server“ entfällt (keine Seite mehr).                                                                                                                                                                         |
| N-T7        | Artefakt-Allowlist `.md`/`.json`/`.png`/`LICENSE`, PNG-Chunk-Prüfung statt CSP-/HTML-Prüfung; Commit-Skript ohne Schreibrecht, Push-Job ohne CC-Setup-Code, Git-Bundle als Übergabe.                                                  |
| N-E4        | Actions im öffentlichen Repo aus; Rechte und SHA-Pinning gelten für das private `portfolio-publisher`.                                                                                                                                |
| N-R1        | Quell-Commit nicht mehr in der öffentlichen Commit-Nachricht; Nachweis über Tag-Zuordnung und privates Protokoll.                                                                                                                     |
| N-D1        | Neue Grenzen für Bilder (2 MB, Pixelmaße) und Markdown (100 KB).                                                                                                                                                                      |
| Neu N-I12   | **Bild-Metadaten** (Text-Chunks, Zeitstempel, EXIF, Farbprofil-Namen) verraten Programm, Gerät, Zeit oder Namen → Chunk-Allowlist beim Übernehmen, Prüfung in `check`, Build und im `assemble`-Skript.                                |
| Neu N-I13   | **Sichtbarer Bildinhalt** (Benutzername/E-Mail in der Seitenleiste, andere Workflow-Namen, Firmennamen, Adressleiste, Taskleiste, Ausführungsdaten) → Checkliste für Marc, nur Arbeitsfläche, Bestätigung im Release-PR. Restrisiko.  |
| Neu N-I14   | **Verknüpfung mit Marcs anderen GitHub-Inhalten** (Autor des Einrichtungs-Commits, Workflow-Datei, öffentliche Protokolle, Commit-Nachricht, Links in READMEs) → Trennungsprüfung in `check`, Abschnitt 6, Org-Mitgliedschaft privat. |
| Neu N-E6    | **Deploy-Key mit Schreibrecht** im privaten Repo: Diebstahl über Workflow-Änderung oder kompromittierte Action → Schlüssel nur im Push-Schritt, Actions per SHA, nur Marc hat Zugriff, Austausch per Hilfsskript.                     |
| Restrisiken | „Erzeugte Seite ansehen“ wird zu „README-Vorschau und Screenshots ansehen“; Satz zu „Pages abschalten“ im schlimmsten Fall wird zu „Release-Commit zurücknehmen / Repo privat stellen“.                                               |

Unverändert: N-S1–N-S4, N-T1–N-T6, N-T8, N-I1, N-I3–N-I8, N-I11, N-D2, N-D3, N-E1, N-E3, N-E5.

## Umsetzung

Reihenfolge (sicherheitsrelevant = Label `security`):

1. #75 – Bedrohungsmodell anpassen (security) · sicherheitsrelevant · sofort
2. #76 – n8n: Prototypen für Screenshots vorbereiten (n8n) · parallel zu #75
3. #77 – Paket umbauen: Seite entfernen, Markdown- und Konsistenzprüfung, `build` neu (backend) ·
   sicherheitsrelevant · nach #75
4. #78 – Screenshot-Übernahme und PNG-Prüfung (backend) · sicherheitsrelevant · nach #75,
   parallel zu #77
5. #80 – README-Texte (frontend, Moderator steuert Inhalt und Layout) · nach #77
6. #81 – Marcs manuelle Schritte (manual:marc) · Teil 1 Screenshots nach #76, Teil 2 Einrichtung
   nach #79 · sicherheitsrelevant
7. #79 – Veröffentlichung umstellen (devops, geschützte Dateien) · sicherheitsrelevant · nach
   #75, #77, #78 (E5 = Variante B entschieden)
8. #33 – Release v1.0.0 über PR #70 (backend) · nach allen oben

**PR #70** (`feat/33-release-v1`) wird **weiterverwendet, nicht geschlossen**: Er wird nach dem
Merge von #77 auf `main` neu aufgesetzt (rebase) und im Umfang angepasst: `workflow.json` nach Marcs
Anordnung neu pullen, `meta.json` auf das neue Schema kürzen, die bisherigen Texte (problem,
solution, steps, setup) wandern in die README-Dateien (#80), `portfolio.json` ohne `introEn`/
`summaryDe`, Screenshots per `screenshot`-Befehl. Die Änderung an `build.ts` (`local-path` auf
dem Rohtext) und ihr Test wandern in #77, damit die Prüfregel getrennt reviewt wird;
`render.test.ts`-Änderungen entfallen.
