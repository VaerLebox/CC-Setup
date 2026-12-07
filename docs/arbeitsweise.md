# Arbeitsweise

## Rollen

| Agent         | Aufgabe                                                     | Darf Code ändern                  |
| ------------- | ----------------------------------------------------------- | --------------------------------- |
| moderator     | Gespräch mit Marc, Issues, Verteilung, Überwachung, Bericht | nein                              |
| architect     | Zerlegung großer Features, Architekturentscheidungen        | nur `docs/`                       |
| backend       | `apps/pc-server`, `packages/shared`                         | ja                                |
| frontend      | `apps/web`                                                  | ja                                |
| mobile        | `apps/mobile`                                               | ja                                |
| test-engineer | Testlücken schließen auf PR-Branches                        | nur Tests                         |
| security      | Bedrohungsmodelle, Sicherheitsreview                        | nur `docs/`                       |
| reviewer      | Review jedes PRs                                            | nein                              |
| devops        | Workflows, Build, Werkzeuge                                 | ja, Regeldateien nur mit Freigabe |
| efficiency    | Token-Effizienz beraten, schlägt Issues vor                 | nein                              |

## Lebenszyklus einer Anforderung

1. Moderator schreibt ein Issue mit Akzeptanzkriterien.
2. Bei großen Features: Architect zerlegt in Teil-Issues und schreibt eine ADR.
3. Bei sicherheitsrelevanten Features: Security schreibt ein Bedrohungsmodell; die
   Gegenmaßnahmen werden Akzeptanzkriterien.
4. Ein Spezialist setzt das Issue in einem eigenen Git-Worktree auf einem Branch um
   (Test zuerst) und öffnet einen Draft-PR. Ein Hook lässt ihn erst "fertig" melden, wenn
   `pnpm verify` grün ist.
5. Test-Engineer, Reviewer und bei Bedarf Security prüfen den PR lokal.
6. Der Moderator markiert den PR als bereit und schaltet Auto-Merge ein.
7. GitHub führt alle Pflicht-Prüfungen aus (inkl. KI-Review) und merged erst, wenn alles grün ist.
8. Schlägt etwas fehl, beauftragt der Moderator den zuständigen Agenten mit dem Fehler
   (höchstens drei Runden, danach Bericht an Marc).
9. Nach jedem abgeschlossenen Epic/Feature (nicht nach jedem PR) wertet der Efficiency-Berater
   den Token-Verbrauch aus; seine Vorschläge legt der Moderator als Issues an.

## Schutzschichten

1. **Permissions** (`.claude/settings.json`): verbotene Befehle (Force-Push, Secrets, Repo-
   Einstellungen, `.env` lesen).
2. **Wächter-Hook** (`.claude/hooks/guard.mjs`, getestet): blockiert u. a. Pushes und Commits auf
   `main`, Merges ohne `--auto`, Freigaben durch Agenten, Änderungen am Repo-Schutz über die API,
   `--no-verify`, gefährliches Löschen. Der Moderator darf keine Dateien ändern und nicht committen.
   Änderungen an Regeldateien fragen nach Marcs Zustimmung.
3. **Prüfung vor "fertig"** (`verify-before-stop.mjs`): umsetzende Agenten müssen `pnpm verify`
   bestehen.
4. **GitHub-Ruleset**: `main` nur über PRs mit allen Pflicht-Prüfungen; Regeldateien brauchen
   Marcs Freigabe (CODEOWNERS).
