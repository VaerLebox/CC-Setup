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
