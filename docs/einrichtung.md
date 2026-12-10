# Einrichtung

Einmalig auf deinem PC und auf GitHub. Danach läuft alles über den Chat mit dem Moderator.

## 1. Programme installieren

Läuft Claude Code bei dir in WSL, führe alle Befehle in einem WSL-Terminal aus (Node.js, Git und
die GitHub CLI dann ebenfalls in WSL installieren). Unter reinem Windows in PowerShell:

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install GitHub.cli
corepack enable
```

In WSL (Node über nvm) ebenfalls `corepack enable pnpm` ausführen. Das legt `pnpm` im bin-Ordner
der nvm-Node-Version ab (keine Root-Rechte, keine globale npm-Installation). Danach muss
`pnpm --version` die Version aus `packageManager` in `package.json` zeigen. Nach einem Wechsel
der Node-Version den Befehl in der neuen Version wiederholen. Fehlt `pnpm`, blockiert der
Stop-Hook mit genau diesem Hinweis.

Claude Code installieren und anmelden: siehe <https://code.claude.com/docs/en/setup>.

## 2. Bei GitHub anmelden und Repo holen

```powershell
gh auth login
gh repo clone VaerLebox/CC-Setup
cd CC-Setup
pnpm install
```

## 3. Claude-Abo für das KI-Review in GitHub freischalten

```powershell
claude setup-token
```

Den angezeigten Token kopieren und auf GitHub unter
**Settings → Secrets and variables → Actions → New repository secret** speichern:

- Name: `CLAUDE_CODE_OAUTH_TOKEN`
- Wert: der Token

## 4. Repo-Einstellungen

Einmal im Repo-Ordner ausführen (WSL, Linux oder Git Bash, angemeldet mit `gh auth login`):

```sh
bash scripts/repo-einstellungen.sh
```

Das Skript setzt (Vorlage für den Branch-Schutz: `.github/rulesets/main.json`):

- `main` geschützt: nur über Pull Requests, nur Squash-Merge, lineare Historie
- Pflicht-Prüfungen: `ci-ok`, `security-ok`, `ai-review`, `pr-title`, keine neuen CodeQL-Funde
  ab Schweregrad "hoch"
- Änderungen an Regeldateien brauchen deine Freigabe. Am Schutz vorbei mergen darf nur dein
  Konto (Bypass für dich persönlich; lehnt GitHub das ab, nimmt das Skript die Rolle Admin
  und warnt deutlich). **Wichtig:** "nur du" gilt erst, wenn die Agenten eine eigene
  Bot-Identität benutzen (Issue #28). Bis dahin handeln Agenten mit deinem Zugang und könnten
  den Bypass ebenfalls nutzen. Neue Pushes entwerten eine bereits erteilte Freigabe
  (`dismiss_stale_reviews_on_push`).
- `ai-review` ist bei Entwürfen **absichtlich rot**: Entwürfe werden nicht geprüft, und ein
  übersprungener Pflicht-Check würde auf GitHub als bestanden zählen. Sobald du den PR auf
  "Ready for review" setzt, startet ein neuer Lauf, der entscheidet. Dependabot-PRs bekommen
  ein grünes `ai-review` ohne KI-Prüfung (CI und Security prüfen sie), aber nur, wenn alle
  Commits von `dependabot[bot]` stammen und von GitHub verifiziert sind; sonst läuft das
  echte Review.
- Auto-Merge an, Branches nach dem Merge löschen
- Secret Scanning mit Push-Schutz, Dependabot-Warnungen und -Sicherheitsupdates, private
  Meldung von Sicherheitslücken
- Workflows von fremden Forks laufen erst nach Freigabe

## 5. Starten

Im Ordner `CC-Setup`:

```powershell
claude
```

Der Moderator startet automatisch. Beschreibe einfach, was du haben möchtest.

## 6. Admin-Ablauf (für alle Einstellungen, die nur du ändern darfst)

Ab der Umstellung auf das Bot-Konto (#28) ist in WSL **nur der Bot** angemeldet. Für Einstellungen
mit Admin-Rechten (Skripte `repo-einstellungen.sh`, `schaufenster-einstellungen.sh`, `schaufenster-schluessel.sh`) meldest du
dich kurz und getrennt als du selbst an. Würdest du dich einfach normal anmelden, hätten alle
Agenten wieder deine Admin-Rechte. Deshalb immer genau so:

1. **Kein Agent läuft:** alle Claude-Code-Fenster schließen. Prüfen mit `pgrep -af claude`
   (keine Ausgabe).
2. Ein **neues Ubuntu-Terminal** öffnen.
3. Wegwerf-Ordner für die Anmeldung: `export GH_CONFIG_DIR="$(mktemp -d)"`, danach
   `trap 'rm -rf "$GH_CONFIG_DIR"' EXIT`.
4. Anmelden: `gh auth login --hostname github.com --web --insecure-storage`. **Nicht**
   `gh auth setup-git` ausführen.
5. Prüfen: `gh api user --jq .login` zeigt `VaerLebox`.
6. Das Skript ausführen (siehe unten).
7. Abmelden und aufräumen: `gh auth logout --hostname github.com`, dann
   `rm -rf "$GH_CONFIG_DIR"` und das Terminal schließen.
8. **Anmeldung bei GitHub widerrufen** (Browser): Profilbild → Settings → Applications → Reiter
   „Authorized OAuth Apps“ → bei „GitHub CLI“ die drei Punkte → **Revoke**.
9. In einem neuen Terminal prüfen: `gh api user --jq .login` zeigt wieder den Bot, und
   `ls -d /tmp/tmp.*` zeigt keinen übrig gebliebenen Wegwerf-Ordner.

Die Web-Anmeldung der GitHub-CLI fordert immer mindestens die Berechtigungen `repo`, `read:org`
und `gist` an; du kannst sie nicht einzeln wählen. Die Skripte prüfen selbst, ob `repo`
vorhanden ist, und brechen sonst mit einer klaren Meldung ab, bevor etwas geändert wird.

## 7. Schaufenster einrichten (n8n-Portfolio, einmalig)

So funktioniert es (ADR 0005, Abschnitt 6): Das Schaufenster ist ein **öffentliches** Repo ohne
Workflow-Dateien und ohne Actions. Der „Veröffentlichen“-Knopf liegt in einem zweiten, **privaten**
Repo `portfolio-publisher` derselben Organisation. Es schreibt mit einem Schlüssel (Deploy-Key)
ins öffentliche Repo, der **nur dort** gilt. So stehen im öffentlichen Repo nur Commits
`release: vX.Y.Z` vom Bot `github-actions[bot]`, und nichts zeigt auf dein Konto oder CC-Setup.

Voraussetzung: Die Organisation `marc-schlueter-automation` existiert, und der Moderator hat
gemeldet, dass #79 gemergt ist. Falls die Organisation noch fehlt, lege sie zuerst an
(github.com/organizations/plan, Plan **Free**). Schalte danach in der Organisation unter
**Settings → Member privileges** die Option **Deploy keys** ein; ohne sie lehnt
`schaufenster-schluessel.sh` den Schlüssel ab.

### 7.1 Öffentliches Repo anlegen (Browser)

1. github.com → „+“ → **New repository**. Besitzer `marc-schlueter-automation`, Name
   `n8n-automation-portfolio`, **Public**.
2. **Alles leer lassen:** kein Haken bei „Add a README file“, keine Lizenz, kein `.gitignore`.
3. **Create repository.** GitHub Pages **nicht** einschalten.

### 7.2 Privates Repo anlegen (Browser)

1. „+“ → **New repository**. Besitzer `marc-schlueter-automation`, Name `portfolio-publisher`,
   **Private**.
2. Auch hier alles leer lassen (kein README). In diesem Repo soll später nur eine Datei liegen.
3. **Create repository.** Keine weiteren Personen einladen; nur du hast Zugriff.

### 7.3 Organisation prüfen (Browser)

1. Org `marc-schlueter-automation` → **People**: deine Mitgliedschaft steht auf **Private**.
2. Org-Profil (Name, Beschreibung, Website): kein Link auf dein persönliches Konto oder CC-Setup.

### 7.4 Einstellungen und Schlüssel setzen (Admin-Ablauf)

Mach den Admin-Ablauf aus Abschnitt 6 bis einschließlich Schritt 5 und wechsle dann in den Ordner
`~/CC-Setup`:

```sh
cd ~/CC-Setup
```

Einstellungen des öffentlichen Repos (Issues, Wiki, Projekte aus; nur Squash-Merge; Secret
Scanning mit Push-Schutz; **Actions aus**; vier Rulesets):

```sh
bash scripts/schaufenster-einstellungen.sh marc-schlueter-automation/n8n-automation-portfolio
```

Schreibschlüssel anlegen (erzeugt den Schlüssel in einem Wegwerf-Ordner, trägt ihn im öffentlichen
Repo als Deploy-Key mit Schreibrecht ein, legt den privaten Teil als Secret `PORTFOLIO_DEPLOY_KEY`
im privaten Repo ab, löscht alle lokalen Kopien und stellt die Rechte des privaten Repos auf das
Nötigste):

```sh
bash scripts/schaufenster-schluessel.sh setup marc-schlueter-automation/n8n-automation-portfolio marc-schlueter-automation/portfolio-publisher
```

Du siehst den Schlüssel nie und musst nichts kopieren. Beide Skripte brechen bei einem Fehler ab,
bevor etwas halb eingerichtet bleibt.

### 7.5 Kontrolle (noch im Admin-Ablauf)

Jeder Befehl einzeln; erwartet ist jeweils das Ergebnis in der zweiten Spalte.

| Befehl                                                                                              | Erwartet                               |
| --------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `gh api repos/marc-schlueter-automation/n8n-automation-portfolio/actions/permissions --jq .enabled` | `false`                                |
| `gh api repos/marc-schlueter-automation/n8n-automation-portfolio/keys --jq '.[].title'`             | genau eine Zeile `portfolio-publisher` |
| `gh api repos/marc-schlueter-automation/n8n-automation-portfolio/rulesets --jq '.[].name'`          | vier Namen                             |
| `gh api repos/marc-schlueter-automation/portfolio-publisher/collaborators --jq '.[].login'`         | keine weiteren Personen außer dir      |
| `gh secret list --repo marc-schlueter-automation/portfolio-publisher`                               | `PORTFOLIO_DEPLOY_KEY`                 |
| `gh variable list --repo marc-schlueter-automation/portfolio-publisher`                             | `SOURCE_REPO`, `TARGET_REPO`           |

Weicht etwas ab, sag es dem Moderator (ohne Schlüssel oder Token zu nennen). Danach den
Admin-Ablauf ab Schritt 7 beenden (abmelden, Anmeldung widerrufen).

### 7.6 Workflow-Datei im privaten Repo anlegen (Browser)

1. In CC-Setup die Datei `.github/showcase/publish-portfolio.yml` öffnen, **Raw** → alles
   markieren und kopieren.
2. Im leeren Repo auf den Link **creating a new file** klicken (oder **Add file → Create new file**).
   Dateiname: `.github/workflows/publish-portfolio.yml` (beim Tippen der Schrägstriche entstehen
   die Ordner). Inhalt einfügen, **Commit directly to the main branch**.
3. Prüfen: Reiter **Actions** zeigt links „Publish portfolio“.

Das ist die **einzige** Datei in diesem Repo. Ändert der Moderator die Vorlage in CC-Setup (nur
mit deiner Freigabe), überträgst du die neue Fassung genauso von Hand.
**Wichtig:** Nach jeder Änderung der Vorlage musst du die Datei erneut in `portfolio-publisher`
kopieren (die Datei dort ersetzen). Sonst läuft weiter die alte Fassung.

### 7.7 Schlüssel austauschen oder bei Verdacht sperren

- **Regelmäßig oder nach einem Umzug des Rechners:** Admin-Ablauf (Abschnitt 6), dann
  `bash scripts/schaufenster-schluessel.sh rotate marc-schlueter-automation/n8n-automation-portfolio marc-schlueter-automation/portfolio-publisher`.
  Das Skript trägt den neuen Schlüssel ein, aktualisiert das Secret und entfernt erst dann den
  alten; danach gibt es wieder genau einen Deploy-Key.
- **Verdacht auf Diebstahl:** Sofort im Browser im öffentlichen Repo **Settings → Deploy keys →
  Delete** (wirkt sofort). Danach ein neuer Schlüssel mit `setup` (Befehl wie in 7.4). Ein
  gestohlener Schlüssel kann nur neue Commits anhängen; Löschen und Force-Push sind für alle
  gesperrt.

## 8. Eine Version veröffentlichen

1. Der Moderator meldet: „Release-PR für Version X.Y.Z gemergt, Tag `portfolio-vX.Y.Z` gesetzt“.
   Ablauf der Agenten: Der Release-PR erhöht `version` in `apps/n8n-portfolio/portfolio.json` und
   ergänzt `CHANGELOG.md`. Nach dem Merge setzt ein Agent den Tag auf den Merge-Commit
   (`git tag -a portfolio-vX.Y.Z <merge-commit> -m "portfolio X.Y.Z"`, dann
   `git push origin portfolio-vX.Y.Z`). Der Tag ist danach gesperrt und lässt sich nicht
   verschieben oder löschen.
2. Beim **ersten Mal**: die README-Vorschau und jedes Screenshot-Bild einmal selbst ansehen
   (siehe Bedrohungsmodell, Restrisiken).
3. Im **privaten** Repo `portfolio-publisher`: **Actions → Publish portfolio → Run workflow**,
   Branch `main`, Version `X.Y.Z` (ohne `v`) eingeben, **Run workflow**.
4. Der Lauf hat drei Teile: `build` (baut und prüft), `assemble` (macht den Release-Commit und
   packt ihn in ein Bundle) und `push` (prüft das Bundle noch einmal und schreibt Commit
   `release: vX.Y.Z` plus Tag `vX.Y.Z` ins öffentliche Repo).
5. Bricht ein Lauf ab, steht der Grund im Log (z. B. „Tag commit is not part of main“ oder
   „tag vX.Y.Z already exists“). Es wurde dann nichts veröffentlicht. Dem Moderator die
   Fehlermeldung geben, keine Schlüssel.
6. Kontrolle: das öffentliche Repo **ohne Anmeldung** ansehen (privates Browserfenster): nur
   Inhalt und Commits `release: vX.Y.Z` von `github-actions[bot]`, kein Hinweis auf dich oder
   CC-Setup.
7. Zurücknehmen: Commits und Tags werden nie verändert oder gelöscht. Soll das Schaufenster auf
   einen alten Stand, bittest du den Moderator um einen neuen Release mit der letzten guten
   Version. Im Notfall stellst du das öffentliche Repo auf privat (Settings → General → Danger
   Zone → Change visibility).
