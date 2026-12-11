# 0006 – n8n-Portfolio: Unter-Workflows im Schaufenster

- Status: vorgeschlagen (2026-12-11); Punkt „Import mit einem Verknüpfungsschritt“ (Abschnitt 1)
  braucht Marcs Bestätigung
- Datum: 2026-12-11
- Issue: #119 (Anlass: #109, Kommentar „Erweiterung“; PR #111)
- Ergänzt ADR 0005 (Aufbau, Prüfungen, Veröffentlichung). Alles andere aus ADR 0004/0005 gilt
  weiter.

## Kurzfassung (für Marc)

- **Ein Unter-Workflow ist eine eigene Datei im Ordner des Haupt-Workflows**, kein eigenes
  Projekt: `workflows/<slug>/sub-<name>.json` plus Bild `screenshot-sub-<name>.png`. Er bekommt
  keine Zeile in der Übersichtstabelle und zählt nicht zur Höchstzahl 4.
- **Import:** Wer das Projekt nutzt, importiert zuerst die Unter-Workflow-Datei, dann den
  Haupt-Workflow, und wählt im Knoten „Execute Workflow“ den Unter-Workflow aus der Liste aus (ein
  Klick, steht in der README). Ein Import in einer einzigen Datei wäre möglich, kostet aber
  deutlich mehr Prüf-Code und birgt das Risiko, dass Bild und Datei auseinanderlaufen (Abschnitt
  „Alternativen“). **Bitte bestätigen**, dass dieser eine Verknüpfungsschritt für dich in Ordnung
  ist.
- **Keine internen IDs im Schaufenster:** `pull` entfernt die n8n-ID des Unter-Workflows aus dem
  Haupt-Workflow; `check` blockiert jede übrig gebliebene ID und jede eingebettete Workflow-Kopie.
- **Fehlerbehandlung im Workflow selbst** (Fehlerausgang am Knoten), kein separater
  „Error Workflow“: der läuft in n8n nur bei aktivierten Workflows und nie bei Testläufen, wäre
  also weder testbar noch mit „nicht aktivieren“ vereinbar.
- **Veröffentlichung:** Die Datei-Allowlist im Veröffentlichungs-Workflow (geschützte Datei) und
  deine Kopie im privaten Repo `portfolio-publisher` müssen um die zwei neuen Dateinamen ergänzt
  werden. Das braucht deine Freigabe und einen kurzen Handgriff von dir.

## Kontext

- ADR 0005: pro Prototyp ein Ordner `workflows/<slug>/` mit genau `workflow.json`, `meta.json`
  (nicht veröffentlicht), `README.md`, `screenshot.png`; `check` meldet jede andere Datei als
  `unexpected-file`. Höchstens 4 Slugs in `portfolio.json`.
- #109 (Erweiterung, Marc 2026-12-11): Der Mahnlauf `overdue-invoice-reminders` bekommt die
  Stufenberechnung als Unter-Workflow (Knoten „Execute Workflow“ / „Execute Sub-workflow“) und
  einen Fehlerpfad oder Fehler-Workflow.
- Marcs verbindliche Vorgaben: (1) Unter-Workflows sind keine eigenen Projekte (keine Zeile in
  `showcase/README.md`, zählen nicht zur 4), sie liegen beim Slug des Haupt-Workflows; (2) die
  README des Haupt-Workflows zeigt und erklärt beide Screenshots; (3) „der Workflow enthält seine
  Unter-Workflows“: wer das Projekt importiert, bekommt ein lauffähiges Setup.
- Stand des Codes (geprüft 2026-12-11):
  - Der Sanitizer übernimmt aus `settings` nur `executionOrder`; die Einstellung „Error workflow“
    (`settings.errorWorkflow`, eine interne ID) fällt also schon heute weg.
  - Der Sanitizer arbeitet strukturell auf Knoten. Ein Workflow, der **als Text in einem
    Parameter** steckt (`workflowJson`), wird nicht strukturell bereinigt (Zugangsdaten-Verweise,
    `pinData`, IDs blieben stehen); nur die Textregeln greifen. Das ist heute eine Lücke, die
    `check` schließen muss, egal welche Variante gewählt wird.
  - Die Pfad-Allowlist steht dreifach: `src/showcase.ts` (`WORKFLOW_FILE`),
    `publish/assemble-release.mjs` (CODEOWNERS) und `.github/showcase/publish-portfolio.yml`
    (`path_pattern`, geschützt; Marcs Kopie liegt im privaten Repo `portfolio-publisher`).

## Recherche (geprüft am 2026-12-11)

- **Execute-Sub-workflow-Knoten** (`n8n-nodes-base.executeWorkflow`, Versionen 1–1.4):
  `source` = `database` (Standard) oder `parameter` („Define Below“, Feld `workflowJson`);
  `workflowId` ab 1.1 als Auswahlfeld (Resource Locator: `value`, `mode`, `cachedResultName`,
  `cachedResultUrl` = `/workflow/<id>`); Eingaben über `workflowInputs`. Ältere Versionen kennen
  zusätzlich „Local File“ (`workflowPath`) und „URL“ (`workflowUrl`)
  ([Doku](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.executeworkflow/),
  [Quelltext](https://github.com/n8n-io/n8n/blob/master/packages/nodes-base/nodes/ExecuteWorkflow/ExecuteWorkflow/ExecuteWorkflow.node.ts)).
  Die Eingabefelder des Unter-Workflows erscheinen im aufrufenden Knoten nur bei `database`.
- **Error Workflow:** wird in den Workflow-Einstellungen per ID verknüpft; die Error-Trigger-
  Ausführung läuft nur bei automatischen (produktiven) Ausführungen, nicht bei manuellen Tests,
  und der Fehler-Workflow muss veröffentlicht sein
  ([Error handling](https://docs.n8n.io/flow-logic/error-handling/),
  [Publishing in n8n 2.0](https://support.n8n.io/article/understanding-workflow-publishing-in-n-8-n-2-0)).
- **Unveröffentlichte Unter-Workflows:** Laut n8n-Hilfe rufen Haupt-Workflows die
  veröffentlichte Version eines Unter-Workflows auf; ob ein manueller Testlauf einen nur
  gespeicherten Unter-Workflow aufrufen kann, sagt die Doku nicht eindeutig. Muss beim Bau von
  #109 einmal ausprobiert werden (siehe Umsetzung).
- **Import:** Beim Import über die Oberfläche vergibt n8n neue IDs; eine Verknüpfung per ID
  überlebt den Import also in keinem Fall.

## Entscheidung

### 1. Ablage: eigene Dateien im Slug-Ordner (Variante A)

```
workflows/<slug>/
  workflow.json                 # Haupt-Workflow, NUR per pull
  meta.json                     # Maschinendaten, nicht veröffentlicht (erweitert, siehe unten)
  README.md                     # von Hand, zeigt und erklärt Haupt- und Unter-Workflows
  screenshot.png                # Haupt-Workflow, NUR per screenshot-Befehl
  sub-<name>.json               # Unter-Workflow, NUR per pull --sub
  screenshot-sub-<name>.png     # Unter-Workflow, NUR per screenshot --sub
```

- `<name>`: Slug-Format (`/^[a-z0-9]+(-[a-z0-9]+)*$/`), höchstens 40 Zeichen. Höchstens **2**
  Unter-Workflows pro Slug (Mahnlauf braucht 1; Gesamtgröße des Artefakts bleibt ≤ 20 MB).
- Unter-Workflows stehen **nicht** in `portfolio.json`; die Grenze 1–4 gilt unverändert nur für
  Slugs. Die Wurzel-README verlinkt nur den Slug-Ordner und `screenshot.png`, nie eine
  `sub-…`-Datei.
- Verknüpfung nach dem Import: ein Schritt in der README unter `Import` (zuerst
  `sub-<name>.json` importieren, dann `workflow.json`, im Knoten den Unter-Workflow aus der Liste
  wählen). Die Einstellung „This workflow can be called by“ fällt beim Bereinigen weg; der
  n8n-Standard (Workflows desselben Besitzers) reicht für Importierende.
- **Fehlerbehandlung:** im Workflow selbst (Fehlerausgang `onError: continueErrorOutput` am
  Execute-Workflow-Knoten, im Unter-Workflow „Stop and Error“ für ungültige Daten). Ein
  separater Error Workflow ist **Nicht-Ziel** (nicht per Testlauf prüfbar, braucht Aktivierung).
  Er ließe sich später als weiterer `sub-…`-Eintrag ergänzen, dann mit ADR-Nachtrag.

### 2. `pull`

- `pull <workflowId> <slug>` wie bisher, zusätzlich `pull <workflowId> <slug> --sub <name>`.
- Mit `--sub`: gleicher Ablauf (Rohdatei außerhalb des Repos, Sanitizer, `checkWorkflow`), Ziel
  `workflows/<slug>/sub-<name>.json`. Der Slug-Ordner und `meta.json` müssen schon existieren
  (erst Haupt-Workflow pullen). `pull` trägt `{ name, requiredCredentials }` in
  `meta.subWorkflows` ein bzw. aktualisiert nur diesen Eintrag (sortiert nach `name`).
- **Keine n8n-IDs im Repo:** weder in `meta.json` noch in Dateien. Die ID wird wie heute nur beim
  Aufruf übergeben (CC-Setup ist öffentlich).
- **Sanitizer, neu für Knoten `n8n-nodes-base.executeWorkflow` und
  `@n8n/n8n-nodes-langchain.toolWorkflow`:** `workflowId` wird zu
  `{ "__rl": true, "mode": "list", "value": "", "cachedResultName": <Name> }` (bei Version 1 als
  Text: `""`). `cachedResultUrl` fällt weg. `cachedResultName` (Name des Unter-Workflows) bleibt,
  damit Importierende und `check` wissen, welcher Unter-Workflow gemeint ist; er läuft durch die
  normalen Textregeln. `source` ≠ `database` und die Felder `workflowJson`, `workflowPath`,
  `workflowUrl` werden **nicht** bereinigt, sondern als Befund gemeldet (siehe 4.).

### 3. `screenshot`

- `screenshot <slug> <datei.png>` wie bisher, zusätzlich
  `screenshot <slug> <datei.png> --sub <name>` → schreibt `screenshot-sub-<name>.png`. `<name>`
  muss in `meta.subWorkflows` stehen (also erst `pull --sub`). Gleiche Prüfung, gleiche
  Metadaten-Entfernung, gleiche Grenzen.
- Ablage für Marc: `%USERPROFILE%\Desktop\n8n-portfolio-screenshots\<slug>--sub-<name>.png`.
- Reihenfolge wie ADR 0005 §3: n8n-Agent fertig → Marc ordnet **beide** Workflows an und
  fotografiert → `pull` (Haupt und `--sub`) + `screenshot` (Haupt und `--sub`).

### 4. `check` (und damit `build`)

Erweiterungen, alle als Befund (Abbruch):

| Regel                                                                                                                                                                                                   | Befundart                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Jeder Eintrag in `meta.subWorkflows` hat `sub-<name>.json` und `screenshot-sub-<name>.png`.                                                                                                             | `missing-file`             |
| Jede `sub-…`- oder `screenshot-sub-…`-Datei ohne Eintrag in `meta.subWorkflows`; mehr als 2 Einträge.                                                                                                   | `unexpected-file`          |
| `sub-<name>.json`: dieselben Regeln wie `workflow.json` (kanonische Form, `checkWorkflow`, Trennungsprüfung auf Rohtext und geparsten Texten).                                                          | wie bisher                 |
| `screenshot-sub-<name>.png`: dieselbe PNG-Prüfung wie `screenshot.png`.                                                                                                                                 | `image-*`                  |
| Execute-Workflow-/Tool-Workflow-Knoten in **jeder** veröffentlichten JSON: `source` fehlt oder ist `database`; keine Felder `workflowJson`, `workflowPath`, `workflowUrl`; `workflowId.value` ist `""`. | `workflow-reference` (neu) |
| Irgendein String in einer veröffentlichten Datei enthält `/workflow/<id>` (ID ≥ 8 Zeichen `[A-Za-z0-9]`).                                                                                               | `workflow-reference` (neu) |
| Jeder Execute-Workflow-Knoten im Haupt-Workflow nennt per `cachedResultName` den `name` eines `sub-…`-Workflows desselben Ordners; jeder Unter-Workflow wird mindestens einmal aufgerufen.              | `inconsistent`             |
| Jeder Unter-Workflow beginnt mit genau einem Knoten `n8n-nodes-base.executeWorkflowTrigger` und hat keinen anderen Trigger.                                                                             | `inconsistent`             |
| Prototyp-README bindet jedes `screenshot-sub-<name>.png` als Bild ein und verlinkt jedes `sub-<name>.json`.                                                                                             | `inconsistent`             |
| `Required credentials` der Prototyp-README nennt die Vereinigung aus Haupt- und Unter-Workflow-Zugangsdaten.                                                                                            | `inconsistent`             |
| Wurzel-README verlinkt oder nennt keine `sub-…`- oder `screenshot-sub-…`-Datei.                                                                                                                         | `inconsistent`             |

- `workflow-reference` ist **nie** über `allowedValues` freigebbar (wie `workshop-reference`).
- `allowedValues` für Unter-Workflows: Pfad mit Präfix `sub-<name>.json:` (analog
  `README.md:<zeile>`), z. B. `sub-level-calculation.json:nodes[2].parameters.url`.
- `build` kopiert die neuen Dateien über dieselbe Datei-Allowlist und prüft die Ausgabe erneut
  (unverändert gegenüber ADR 0005 §5).

### 5. Veröffentlichung

Pfad-Allowlist an beiden Stellen auf denselben Ausdruck erweitern:

```
^(README\.md|LICENSE|CHANGELOG\.md|workflows/[a-z0-9-]+/(workflow\.json|README\.md|screenshot\.png|sub-[a-z0-9-]+\.json|screenshot-sub-[a-z0-9-]+\.png))$
```

- `publish/assemble-release.mjs` (CODEOWNERS) und `.github/showcase/publish-portfolio.yml`
  (geschützt) → Marcs Freigabe. Ein Test stellt sicher, dass beide Ausdrücke und
  `src/showcase.ts` dieselben Dateien zulassen.
- Marc überträgt die geänderte Vorlage danach in `portfolio-publisher` (Browser, eine Zeile).
  Bis dahin bricht ein Release mit Unter-Workflow im Push-Job ab (sicherer Fehlerfall).

## Schnittstellen (Vorschlag, im Paket `apps/n8n-portfolio`)

```ts
/** workflows/<slug>/meta.json – erweitert */
export interface WorkflowMeta {
  slug: string;
  /** Zugangsdaten des Haupt-Workflows (von pull gesetzt) */
  requiredCredentials: string[];
  origin: 'thesis' | 'new';
  /** Pfad: JSON-Pfad in workflow.json, "README.md:<zeile>" oder "sub-<name>.json:<JSON-Pfad>" */
  allowedValues: AllowedValue[];
  /** Neu, optional (fehlt = []); höchstens 2, sortiert nach name, name eindeutig */
  subWorkflows?: SubWorkflowMeta[];
}

export interface SubWorkflowMeta {
  /** Slug-Format, höchstens 40 Zeichen; Dateien sub-<name>.json, screenshot-sub-<name>.png */
  name: string;
  /** Von pull --sub gesetzt */
  requiredCredentials: string[];
}

/** Neue Befundart */
export type FindingKind = /* bisherige */ 'workflow-reference';

// Reine Funktionen (vollständig getestet):
// subWorkflowFiles(name: string): { workflow: string; screenshot: string }
// scrubWorkflowReferences(node): void        (im Sanitizer, nur Execute-/Tool-Workflow-Knoten)
// checkWorkflowReferences(workflow: unknown): Finding[]
// checkSubWorkflowConsistency(parent, subs: Map<string, unknown>, meta): Finding[]
```

## Alternativen

- **B – Unter-Workflow eingebettet im Haupt-Workflow** (`source: parameter`, „Define Below“,
  `workflowJson`), dazu eine Entwicklungskopie in n8n nur für den Screenshot.
  - Vorteil: Import in **einer** Datei, ohne Verknüpfungsschritt.
  - Nachteile: (1) Der Sanitizer müsste Workflows in einem Text-Parameter parsen, bereinigen und
    wieder serialisieren; `check` müsste dasselbe tun (neue Angriffsfläche: JSON in Text, Escapes,
    doppelte Schlüssel). (2) **Drift:** ausgeführt und veröffentlicht wird die eingebettete
    Kopie, fotografiert die Entwicklungskopie. Erkennbar nur, wenn `pull` beide holt und
    Knoten/Verbindungen vergleicht; jede Änderung muss der n8n-Agent an zwei Stellen machen. (3)
    In n8n ist der eingebettete Unter-Workflow nur Text (keine Arbeitsfläche, keine Eingabe-
    felder im Knoten), Importierende sehen ihn nie als Workflow. (4) Ein Error Workflow lässt
    sich gar nicht einbetten. (5) Ein zweiter Screenshot braucht trotzdem eine neue Datei und
    dieselbe Änderung der Veröffentlichungs-Allowlist. Verworfen.
- **C – Wie A in der Werkstatt, aber `pull` bettet den Unter-Workflow beim Übernehmen in den
  Haupt-Workflow ein** (keine Drift, Ein-Datei-Import). Nachteile: veröffentlichte Datei ≠
  getestete Datei (Quelle wird umgeschaltet), Generator-Code in `pull`, dieselbe Prüfung von JSON
  in Text wie bei B, Eingabefelder gehen verloren. Verworfen; ließe sich später auf A aufsetzen,
  weil die Dateiablage gleich bliebe.
- **D – Unterordner `workflows/<slug>/sub/<name>/…`:** sauberer getrennt, aber Pfad-Regex,
  Ordnerprüfung, Link-Auflösung und Symlink-Schutz müssten eine zweite Ebene können. Mehr Code
  für denselben Nutzen. Verworfen.
- **E – Unter-Workflow als eigener Slug mit Kennzeichen „versteckt“:** widerspricht Marcs
  Vorgabe (eigenes Projekt, Ordner auf oberster Ebene). Verworfen.
- **Separater Error Workflow** statt Fehlerpfad: siehe Abschnitt 1 (nicht testbar ohne
  Aktivierung). Zurückgestellt.

## Folgen

- Paket `apps/n8n-portfolio`: `parse.ts` (meta), `sanitize.ts`, `pull.ts`/`pull-cli.ts`,
  `screenshot.ts`, `check-files.ts`, `showcase.ts`, `types.ts`, README des Pakets. Keine neue
  Abhängigkeit.
- Die neue Regel `workflow-reference` gilt auch für die bestehenden zwei Workflows (sie enthalten
  keine Execute-Workflow-Knoten; Test „this repository passes the check“ bleibt grün).
- Geschützte Dateien: `.github/showcase/publish-portfolio.yml`, `apps/n8n-portfolio/publish/`
  → Marcs Freigabe; danach Handgriff im privaten Repo.
- Bedrohungsmodell `docs/threat-models/n8n-portfolio.md`: N-I1 (eingebettetes Workflow-JSON
  umgeht den Sanitizer → `workflow-reference`), neu „interne Workflow-IDs im Export“ (niedrig,
  aber Verknüpfung zur Werkstatt), N-T7 (erweiterte Pfad-Allowlist), N-I13 (zusätzliche Bilder
  in Marcs Checkliste).
- #109 / PR #111: der Mahnlauf wird nach dieser ADR gebaut (siehe Umsetzung). PR #111 bleibt
  offen und wird nach dem Merge des Tooling-Issues auf `main` neu aufgesetzt.

## Umsetzung

Reihenfolge (sicherheitsrelevant = Label `security`):

1. #120 – Bedrohungsmodell ergänzen (security) · sicherheitsrelevant · sofort
2. #121 – Tooling: meta, Sanitizer, `pull --sub`, `screenshot --sub`, `check`-Regeln (backend) ·
   sicherheitsrelevant · nach #120
3. #122 – Veröffentlichungs-Allowlist (devops, geschützte Dateien) · sicherheitsrelevant · nach
   #120, parallel zu #121
4. #109 / PR #111 – Mahnlauf mit Unter-Workflow bauen (n8n) · Bau in n8n sofort möglich, `pull`
   und PR-Aktualisierung erst nach #121. Dabei einmal prüfen, ob ein Testlauf den nur
   gespeicherten (nicht veröffentlichten) Unter-Workflow aufrufen kann; falls n8n die
   Veröffentlichung verlangt, Moderator fragt Marc (der Unter-Workflow hat nur den Execute
   Workflow Trigger, also keinen Zugang von außen).
5. #123 – Marcs Schritte: beide Workflows anordnen und fotografieren, Vorlage im privaten Repo
   aktualisieren (manual:marc) · Bilder nach #109, Vorlage nach #122
