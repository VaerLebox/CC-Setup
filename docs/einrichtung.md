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
mit Admin-Rechten (Skripte `repo-einstellungen.sh`, `schaufenster-einstellungen.sh`) meldest du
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

Voraussetzung: Die Organisation `marc-schlueter-automation` existiert (Teil A von #27), der
Moderator hat gemeldet, dass das Veröffentlichungs-Skript und die Webseiten-Erzeugung (#31, #32)
gemergt sind. Die Webseite hat dann diese Adresse:
<https://marc-schlueter-automation.github.io/n8n-automation-portfolio/>.

### 7.1 Repo anlegen (Browser)

1. github.com → „+“ → **New repository**. Besitzer `marc-schlueter-automation`, Name
   `n8n-automation-portfolio`, **Public**, Haken bei **Add a README file**, keine Lizenz, kein
   `.gitignore`.
2. Das Repo ist jetzt da und hat einen Branch `main`.

### 7.2 Einstellungen setzen: Variante A (Skript)

Nach dem Admin-Ablauf (Abschnitt 6), in Schritt 6 im Ordner `~/CC-Setup`:

```sh
bash scripts/schaufenster-einstellungen.sh marc-schlueter-automation/n8n-automation-portfolio
```

Das Skript prüft zuerst deine Berechtigungen und setzt dann: Issues, Wiki und Projekte aus; nur
Squash-Merge; Secret Scanning mit Push-Schutz; Standard-Rechte des `GITHUB_TOKEN` nur lesend;
Actions dürfen keine Pull Requests freigeben; Actions nur mit vollständigem Commit-SHA; vier
Rulesets (Details unten); GitHub Pages aus `main`, Ordner `/`.

Für CC-Setup selbst legt `bash scripts/repo-einstellungen.sh` (ebenfalls im Admin-Ablauf) jetzt
zusätzlich das Ruleset „portfolio-Tags schützen“ an: Tags `portfolio-v*` lassen sich weder
löschen noch verschieben noch force-pushen, auch nicht durch den Bot.

### 7.3 Einstellungen setzen: Variante B (Klick-Anleitung, gleiches Ergebnis)

Im Repo `n8n-automation-portfolio` als du selbst, unter **Settings**:

1. **General**: bei „Features“ **Wikis**, **Issues** und **Projects** ausschalten. Bei „Pull
   Requests“ nur **Allow squash merging** angehakt lassen, **Automatically delete head branches**
   an.
2. **Advanced Security** (oder „Code security“): **Secret scanning** und **Push protection**
   einschalten.
3. **Actions → General**:
   - „Workflow permissions“: **Read repository contents and packages permissions**, der Haken bei
     **Allow GitHub Actions to create and approve pull requests** bleibt **aus**.
   - „Actions permissions“: **Allow all actions and reusable workflows**, darunter **Require
     actions to be pinned to a full-length commit SHA** anhaken. Speichern.
4. **Rules → Rulesets → New ruleset → New branch ruleset** (bzw. **New tag ruleset**). Vier
   Stück, alle mit „Enforcement status: Active“:
   1. `main nicht löschen` (Branch): Target branches → **Include default branch**. **Keine**
      Bypass-Einträge. Haken bei **Restrict deletions** und **Block force pushes**.
   2. `Tags v* nicht löschen` (Tag): Target tags → **Include by pattern** → `v*`. **Keine**
      Bypass-Einträge. Haken bei **Restrict deletions**, **Block force pushes** und **Restrict updates**.
   3. `main nur Actions und Marc` (Branch): Target **Include default branch**. Bypass list:
      **GitHub Actions** (App) und **dein Konto** hinzufügen, jeweils „Always allow“. Haken bei
      **Restrict updates**.
   4. `Tags v* nur Actions und Marc` (Tag): Target `v*`. Bypass wie bei 3. Haken nur bei **Restrict
      creations**.
5. **Pages**: Settings → Pages → Source **Deploy from a branch**, Branch `main`, Ordner `/ (root)`,
   Save.

Warum vier Rulesets statt einem? Ein Bypass gilt für **alle** Regeln eines Rulesets. Stünden
„Löschen sperren“ und „nur Actions und Marc dürfen ändern“ zusammen, dürfte der Workflow-Token
auch löschen und Force-Push machen. So darf er es nie.

### 7.4 Workflow-Datei einfügen (Browser)

1. In CC-Setup die Datei `.github/showcase/publish-portfolio.yml` öffnen, **Raw** → alles
   markieren und kopieren.
2. Im Repo `n8n-automation-portfolio`: **Add file → Create new file**. Dateiname:
   `.github/workflows/publish-portfolio.yml` (beim Tippen der Schrägstriche entstehen die
   Ordner). Inhalt einfügen, **Commit directly to the main branch** (dein Konto darf wegen des
   Bypasses). Aktualisieren musst du die Datei nur selbst und nur, wenn der Moderator es sagt.
3. Prüfen: Reiter **Actions** zeigt links „Publish portfolio“.

## 8. Eine Version veröffentlichen

1. Der Moderator meldet: „Release-PR für Version X.Y.Z gemergt, Tag `portfolio-vX.Y.Z` gesetzt“.
   Ablauf der Agenten: Der Release-PR erhöht `version` in `apps/n8n-portfolio/portfolio.json` und
   ergänzt `CHANGELOG.md`. Nach dem Merge setzt ein Agent den Tag auf den Merge-Commit
   (`git tag -a portfolio-vX.Y.Z <merge-commit> -m "portfolio X.Y.Z"`, dann
   `git push origin portfolio-vX.Y.Z`). Der Tag ist danach gesperrt und lässt sich nicht
   verschieben oder löschen.
2. Beim **ersten Mal**: die erzeugte Seite einmal selbst ansehen (siehe Bedrohungsmodell,
   Restrisiken).
3. Im Repo `n8n-automation-portfolio`: **Actions → Publish portfolio → Run workflow**, Branch
   `main`, Version `X.Y.Z` (ohne `v`) eingeben, **Run workflow**.
4. Der Lauf hat zwei Teile: `build` (baut und prüft) und `publish` (ein Commit
   `release: vX.Y.Z` und Tag `vX.Y.Z`). Nach 1 bis 2 Minuten ist die Seite unter der Adresse oben
   aktualisiert.
5. Bricht ein Lauf ab, steht der Grund im Log (z. B. „Tag commit is not part of main“ oder
   „tag v1.0.0 already exists“). Es wurde dann nichts veröffentlicht. Dem Moderator die
   Fehlermeldung geben, keine Schlüssel.
6. Zurücknehmen: Der Browser bietet „Revert“ nur für Pull Requests an, nicht für diesen
   direkten Commit. Am einfachsten: in den Settings → Pages die Veröffentlichung abschalten
   (die Seite ist dann sofort offline). Soll die Seite wieder auf einen alten Stand, den
   Moderator bitten, einen neuen Release mit der letzten guten Version zu veröffentlichen.
   Alte Tags und Commits werden nie verändert oder gelöscht.
