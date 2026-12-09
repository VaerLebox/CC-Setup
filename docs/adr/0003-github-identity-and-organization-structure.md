# 0003 – GitHub-Identität und Organisationsstruktur

- Status: vorgeschlagen (wartet auf Marcs Entscheidung, siehe „Offene Entscheidungen“)
- Datum: 2026-12-09
- Issues: #23 (Agenten umgehen den Branch-Schutz), #24 (n8n-Portfolio)

## Kurzfassung (für Marc)

**Problem:** Alle Agenten arbeiten heute mit deinem GitHub-Login. Du bist Admin des Repos, also
darf „du“ am Schutz von `main` vorbei mergen, und weil die PRs von „dir“ stammen, wird deine
Freigabe als Code-Owner nie verlangt. Die Prüfungen gelten für die Agenten also nur, solange sie
sich freiwillig daran halten.

**Empfehlung:**

1. **Ein eigenes Bot-Konto für die Agenten** (GitHub erlaubt neben deinem Konto genau ein
   kostenloses „Maschinenkonto“). Der Bot darf schreiben, aber nichts einstellen und nichts am
   Schutz vorbei mergen. Du bleibst Admin und gibst Regeländerungen im Browser frei.
2. **Zwei kostenlose GitHub-Organisationen:**
   - **Werkstatt** (z. B. `<werkstatt-org>`): hier liegt CC-Setup, hier arbeiten die Agenten.
   - **Schaufenster** (z. B. `<schaufenster-org>`): enthält **nur** das n8n-Portfolio. Firmen
     sehen dort nichts anderes. Der Bot ist dort **kein** Mitglied.
3. **Veröffentlichen ins Schaufenster startest du selbst** per Knopfdruck auf GitHub und gibst
   es frei. Kein Agent hat Schreibzugriff auf das Schaufenster.
4. **Kosten: 0 €.** Alles läuft mit kostenlosen Tarifen, weil beide Repos öffentlich sind.

**Was du dafür tun musst:** ein Bot-Konto anlegen, zwei Organisationen gründen, CC-Setup in die
Werkstatt verschieben und einen Zugangsschlüssel für den Bot erzeugen. Eine Schritt-für-Schritt-
Liste auf Deutsch steht im Issue „Marcs manuelle Schritte“.

## Kontext

- CC-Setup ist ein **öffentliches** Repo im persönlichen Konto `VaerLebox` (geprüft per
  `gh repo view`: `isInOrganization: false`, `visibility: PUBLIC`).
- Das Ruleset `.github/rulesets/main.json` verlangt PRs, Squash, vier Pflicht-Checks, CodeQL und
  Code-Owner-Review (`required_approving_review_count: 0`). Bypass: Repo-Rolle Admin
  (`actor_id 5`) im Modus `pull_request`.
- Befunde aus #23 und dem Sicherheitsreview in PR #19:
  1. Agenten nutzen Marcs `gh`-Login (Admin). PR #3 und #13 wurden per Bypass gemerged.
  2. Autor der PRs ist Marc, einziger Code-Owner ist Marc → Code-Owner-Review wird nie verlangt
     (PR #21 änderte `.claude/` ohne Freigabe).
  3. Ein übersprungener Job meldet „Success“ und erfüllt einen Pflicht-Check
     ([GitHub-Doku](https://docs.github.com/en/actions/using-jobs/using-conditions-to-control-job-execution)).
     Bei PR #21 ersetzte ein übersprungener `ai-review`-Lauf den roten Lauf.
- #24 verlangt ein öffentliches Schaufenster in einer Organisation, in der Firmen **nur** das
  Portfolio sehen.
- Rahmen: kostenlose Tarife, keine Cloud-Dienste ohne Zustimmung, Repo bleibt öffentlich
  (ADR 0002: privat würde im Free-Tarif Rulesets, Pflicht-Checks und CodeQL kosten).

## Recherche (geprüft am 2026-12-09)

| Thema                              | Befund                                                                                                                                                                                                                                                                                    | Quelle                                                                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maschinenkonto                     | „You may maintain no more than one free machine account in addition to your free Personal Account.“ Es muss von einem Menschen angelegt werden, der dafür verantwortlich ist, und wird nur für automatisierte Aufgaben genutzt.                                                           | [GitHub Terms of Service](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service)                                                              |
| Fine-grained Token                 | Gilt für **genau einen** Besitzer (Nutzer oder Organisation) und ausgewählte Repos. Funktioniert **nicht** für Repos, in denen man nur Collaborator ist. Organisationen können eine Freigabe verlangen und Laufzeiten begrenzen. **Kein Zugriff auf die Checks-API.**                     | [Managing personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)              |
| Checks mit Fine-grained Token      | Nutzer berichten, dass `gh pr checks` und `statusCheckRollup` mit Fine-grained Tokens „Resource not accessible“ liefern. **Unbestätigt**, muss bei der Einrichtung getestet werden (Akzeptanzkriterium).                                                                                  | [Community #111324](https://github.com/orgs/community/discussions/111324), [Community #67181](https://github.com/orgs/community/discussions/67181)                  |
| Classic Token                      | Zugriff auf **alle** Repos, auf die das Konto Zugriff hat. Nur damit können Collaborators fremder persönlicher Repos arbeiten.                                                                                                                                                            | wie oben                                                                                                                                                            |
| Collaborator in persönlichem Repo  | Darf pushen, PRs mergen, Releases anlegen, als Code-Owner agieren; darf keine Einstellungen, Deploy-Keys oder Webhooks verwalten. Rollen lassen sich nicht feiner einstellen.                                                                                                             | [Permission levels for a personal account repository](https://docs.github.com/en/account-and-profile/reference/permission-levels-for-a-personal-account-repository) |
| Ruleset-Bypass                     | `bypass_actors[].actor_type`: `Integration`, `OrganizationAdmin`, `RepositoryRole`, `Team`, `DeployKey`, `User`. Modus `pull_request` gilt nicht für Deploy-Keys. Regeltypen u. a. `update`, `creation`, `deletion`, `non_fast_forward`.                                                  | [REST API: Repository rules](https://docs.github.com/en/rest/repos/rules)                                                                                           |
| Rulesets im Free-Tarif             | Sind auf dem öffentlichen CC-Setup heute aktiv und greifen (Rule-Suites aus #23). Die Doku-Seite nennt Tarife nicht vollständig; für öffentliche Repos in Free-Organisationen gilt dasselbe „full feature set“ für öffentliche Repos.                                                     | [GitHub's plans](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)                                                                        |
| Environments                       | Pflicht-Freigaben (required reviewers) und Environment-Secrets sind im Free-Tarif **nur in öffentlichen Repos** verfügbar; Einschränkung auf Branches ebenfalls.                                                                                                                          | [Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)                                     |
| Repo-Transfer                      | Issues, PRs, Wiki, Sterne, Beobachter wandern mit. Webhooks, Secrets und Deploy-Keys bleiben verbunden. Alte Links werden umgeleitet. GitHub Pages wird **nicht** umgeleitet. Lokale Klone brauchen `git remote set-url`. Rulesets werden nicht erwähnt → nach dem Transfer neu anwenden. | [Transferring a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)                                   |
| GitHub Pages / Deployment-Schutz   | In öffentlichen Repos auch in Free-Organisationen verfügbar.                                                                                                                                                                                                                              | [GitHub's plans](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)                                                                        |
| Lokale Lage (auf Marcs PC geprüft) | WSL im NAT-Modus (`wslinfo --networking-mode`), keine `.wslconfig`. Unter Windows ist Git mit Git Credential Manager installiert. Über WSL-Interop können Agenten Windows-Programme starten (`cmd.exe` funktioniert).                                                                     | lokal                                                                                                                                                               |

## Optionen

### (a) Werkstatt-Organisation + Schaufenster-Organisation (empfohlen)

- Werkstatt-Org: CC-Setup (öffentlich), später weitere Arbeits-Repos. Bot ist Mitglied mit
  Rolle **Write** auf CC-Setup.
- Schaufenster-Org: nur `n8n-automation-portfolio` (öffentlich). Bot ist **kein** Mitglied.
- Vorteile: Fine-grained Token für den Bot möglich (ein Besitzer = Werkstatt-Org), Organisations-
  Richtlinien (2FA-Pflicht, Token-Freigabe, maximale Token-Laufzeit, Audit-Log), saubere Trennung,
  Schaufenster zeigt nur das Portfolio.
- Nachteile: zwei Organisationen anlegen, CC-Setup verschieben (einmalig, umkehrbar).

### (b) Eine Organisation für alles

- Firmen würden in der Organisation auch CC-Setup sehen. CC-Setup privat zu stellen hieße im
  Free-Tarif: keine Rulesets, keine Pflicht-Checks, kein CodeQL (ADR 0002). **Verworfen.**

### (c) CC-Setup bleibt im persönlichen Konto, nur eine Schaufenster-Organisation

- Bot wird Collaborator auf CC-Setup. Ein Fine-grained Token ist dafür **nicht** möglich, also
  Classic Token (Zugriff auf alles, was der Bot sehen darf; ohne Organisations-Richtlinien für
  Laufzeit und Freigabe).
- Vorteile: kein Transfer, eine Organisation weniger.
- Nachteile: gröberer Token, keine 2FA-Pflicht und kein Audit-Log für den Bot über eine
  Organisation, Collaborator-Rechte nicht feiner einstellbar. Machbar, aber schwächer.

### (d) GitHub App statt Maschinenkonto (späterer Ausbau)

- Kurzlebige Tokens (1 h), feine Rechte, Checks-API verfügbar. Braucht aber einen privaten
  Schlüssel auf dem PC und ein Skript, das Tokens erzeugt; Commits erscheinen als `<app>[bot]`.
  Mehr Aufwand für Marc. **Nicht jetzt**, aber der Ausweg, falls Fine-grained Tokens dauerhaft
  nicht reichen.

## Entscheidung (Vorschlag)

### 1. Konten

| Konto              | Rolle                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VaerLebox` (Marc) | Besitzer beider Organisationen, einziger Code-Owner, gibt im **Browser** frei. Kein Login mehr in WSL.                                                                |
| `<bot>` (Maschine) | 2FA an, eigene E-Mail-Adresse. Mitglied **nur** der Werkstatt-Org, Rolle **Write** auf CC-Setup. Kein Admin, kein Maintain, kein Bypass. Alle Agenten arbeiten damit. |

### 2. Werkstatt-Organisation `<werkstatt-org>` (GitHub Free)

Einstellungen (Marc, einmalig):

- 2FA für alle Mitglieder verpflichtend.
- Basis-Berechtigung der Mitglieder: **No permission**; Bot bekommt Write nur auf CC-Setup.
- Mitglieder dürfen keine Repos anlegen, löschen, verschieben oder die Sichtbarkeit ändern.
- Fine-grained Tokens: erlaubt, **Freigabe durch Marc erforderlich**, maximale Laufzeit 90 Tage.
- Classic Tokens: gesperrt (nur freigeben, falls die Rückfallregel unten greift).

### 3. Token des Bots

- Fine-grained Token, Besitzer `<werkstatt-org>`, nur Repo CC-Setup, Laufzeit 90 Tage.
- Rechte: Contents R/W, Pull requests R/W, Issues R/W, Workflows R/W (für Änderungen an
  `.github/workflows/`, die ohnehin Marcs Code-Owner-Freigabe brauchen), Actions R,
  Commit statuses R, Metadata R. **Keine** Rechte für Administration, Secrets, Environments,
  Deployments, Pages, Webhooks.
- Gespeichert nur lokal in WSL über `gh auth login --with-token` (ohne Schlüsselbund landet er in
  `~/.config/gh/hosts.yml`, Rechte `0600`). Nie im Repo, nie in `.env` des Repos.
- **Rückfallregel Checks:** Liefert `gh pr checks` bzw. `statusCheckRollup` mit dem Token
  „Resource not accessible“, dann (1) beobachten Moderator und Dashboard den Prüfstand über die
  Actions-API (`gh run list` / `gh run watch`, Recht „Actions: read“); das Mergen entscheidet
  ohnehin GitHub per Auto-Merge. (2) Reicht das nicht, Classic Token mit genau `public_repo`,
  `workflow`, `read:org`; der Bot hat nur Zugriff auf CC-Setup, die Reichweite bleibt also gleich.
  (3) Langfristig Option (d).

### 4. Lokale Anmeldung (WSL)

- In WSL ist **nur der Bot** angemeldet (`gh`, Git-Push über `gh` als Credential-Helper).
  Marcs Login wird in WSL entfernt.
- Git-Identität in WSL: Name des Bots und seine `…@users.noreply.github.com`-Adresse, damit
  Commits dem Bot zugeordnet werden.
- Auf Windows bleiben **keine** GitHub-Zugangsdaten von Marc gespeichert (Git Credential Manager,
  `gh`), weil Agenten über WSL-Interop Windows-Programme starten können. Marc arbeitet mit GitHub
  nur im Browser.

### 5. Ruleset `main schützen` (CC-Setup)

Änderungen gegenüber heute:

- `require_last_push_approval: true` (der letzte Push muss von jemand anderem freigegeben werden
  als dem, der gepusht hat).
- Bypass nur für Marc persönlich (`actor_type: User`, Marcs User-ID, Modus `pull_request`)
  statt für die Rolle Admin. Falls `User` im Free-Tarif abgelehnt wird: Rolle Admin wie bisher
  (nur Marc ist Admin).
- Unverändert: Code-Owner-Review, `required_approving_review_count: 0` (normale PRs mergen nach
  grünen Checks automatisch, Regeldateien brauchen Marcs Freigabe), Pflicht-Checks, CodeQL.

### 6. `ai-review` ohne „übersprungen = bestanden“

- Keine Bedingung mehr auf Job-Ebene.
- Erster Schritt fragt den **aktuellen** Zustand ab (`gh pr view <nr> --json isDraft,author`
  mit `GITHUB_TOKEN`), nicht den Event-Payload:
  - Entwurf → `exit 1` (Entwürfe sind nicht geprüft; beim „Ready“ startet ein neuer Lauf).
  - Autor `dependabot[bot]` → ausdrücklicher Erfolg, Review-Schritte per Schritt-Bedingung aus.
  - Sonst → Review wie bisher.
- Folge: Entwürfe zeigen ein rotes `ai-review`. Das ist gewollt.

### 7. Guard (`.claude/hooks/guard-rules.mjs`) als zweite Linie

Der Schutz liegt jetzt auf dem Server (Bot ohne Rechte). Der Guard ergänzt:

- `git commit` mit `--author`, `-c user.name=…`/`-c user.email=…` oder geänderten
  `GIT_AUTHOR_*`/`GIT_COMMITTER_*`-Variablen wird abgelehnt.
- Aufrufe von Windows-Programmen, die Zugangsdaten liefern können
  (`git-credential-manager*`, `gh.exe`, `cmdkey`), werden abgelehnt.
- Bestehende Regeln (`gh pr merge --admin`, `gh ruleset`, `gh auth`, schreibende
  `gh api`-Aufrufe auf Einstellungen) bleiben.

### 8. Weg ins Schaufenster

- Der Bot hat **keinen** Zugang zur Schaufenster-Org (ein zweiter Token wäre nötig, und Agenten
  könnten dann öffentlich sichtbar Branches, Tags oder Releases anlegen).
- Stattdessen: ein Workflow in CC-Setup, den Marc startet. Er nutzt das Environment
  `showcase-release` (Pflicht-Freigabe durch Marc, nur Branch `main`) und darin einen
  **Deploy-Key** mit Schreibrecht für genau das Schaufenster-Repo. Details in ADR 0004.
- Das Schaufenster-Ruleset erlaubt Änderungen an `main` und Tags nur dem Deploy-Key und Marc.

### 9. Kosten

Alles im Free-Tarif: Organisationen Free, öffentliche Repos mit Rulesets, Pflicht-Checks,
CodeQL, Secret Scanning mit Push-Schutz, Environments mit Pflicht-Freigabe, GitHub Pages und
Actions auf Standard-Runnern. **0 €.**

## Migration (Reihenfolge)

Die Schritte für Marc stehen als deutsche Checkliste in #27 (Teil A); die Agenten-Arbeit in
#26 und #28. Bedrohungsmodell: #25.

1. **Vorbereitung (Agenten, vor dem Transfer, #26):** Fix für `ai-review` (Punkt 6) und
   Ruleset-Vorlage (Punkt 5) per PR; Marc mergt (Regeldateien).
2. **Marc:** Bot-Konto mit 2FA anlegen; Werkstatt- und Schaufenster-Org anlegen und einstellen.
3. **Marc:** CC-Setup in die Werkstatt-Org übertragen (Settings → Danger Zone → Transfer).
4. **Marc:** In WSL `git remote set-url origin https://github.com/<werkstatt-org>/CC-Setup.git`;
   `bash scripts/repo-einstellungen.sh <werkstatt-org>/CC-Setup` mit seinem eigenen Login
   ausführen (Ruleset, Secret Scanning usw. neu anwenden), danach in WSL abmelden.
5. **Marc:** Bot einladen (Write auf CC-Setup), als Bot Token erzeugen, Token-Freigabe in der
   Org bestätigen, in WSL als Bot anmelden, Git-Identität setzen.
6. **Agenten (devops, #28):** Abnahmetest (siehe unten), Doku und Skripte auf neue Adresse.
7. **Abnahmetest (aus #23):** Ein Test-PR des Bots, der `.claude/` ändert, zeigt in der
   Rule-Suite `pull_request: fail`, bis Marc freigibt. Ein Entwurf bekommt nie ein grünes
   `ai-review`. Der Bot kann weder `--admin` mergen noch Rulesets lesen/ändern (403).

## Rückweg

- Transfer ist umkehrbar: Marc kann CC-Setup aus der Org zurück in sein Konto übertragen
  (alte Links leiten weiter).
- Bot aus der Org entfernen und Token widerrufen; Marc meldet sich wieder in WSL an. Damit wäre
  aber der Zustand aus #23 zurück (Schutz nur auf Vertrauensbasis).
- Schaufenster: Pages abschalten, Repo privat stellen oder löschen, Org löschen.

## Folgen

- Sicherheitsgewinn: Pflicht-Checks und Code-Owner-Freigabe gelten serverseitig auch für Agenten.
- Marc muss Regeländerungen aktiv im Browser freigeben; Interimsregel aus #23 entfällt danach.
- Der Token läuft nach 90 Tagen ab; Marc erneuert ihn (Erinnerung als Issue mit Fälligkeit).
- Das Agenten-Dashboard (ADR 0002) nutzt `statusCheckRollup`. Greift die Rückfallregel, braucht
  es die Actions-API als Quelle (eigenes Issue, falls nötig).
- Adressen ändern sich: `scripts/repo-einstellungen.sh`, `docs/einrichtung.md`, `SECURITY.md`
  (geschützt), `LICENSE` bleibt (Copyright-Inhaber ist Marc, nicht die Org).
- Marcs persönliches Profil zeigt seine übrigen öffentlichen Repos weiterhin; die
  Org-Mitgliedschaft ist standardmäßig privat. Das Schaufenster verlinkt nicht auf CC-Setup.
- **Restrisiko:** Die Agenten laufen auf Marcs PC als sein Windows-Nutzer. Ein vollständig
  übernommener Agent könnte über WSL-Interop Windows-Programme starten. Der Server-Schutz fängt
  Fehler und die meisten Prompt-Injections ab, nicht aber jede lokale Übernahme. Das
  Bedrohungsmodell bewertet, ob WSL-Interop eingeschränkt wird (bricht u. a. das Öffnen des
  Browsers für OAuth-Anmeldungen).

## Offene Entscheidung für Marc

**E1 – Organisationsstruktur.** Zwei Organisationen (Option a) oder CC-Setup im persönlichen
Konto lassen und nur eine Schaufenster-Organisation anlegen (Option c)?
**Empfehlung (Standard): Option a.** Nur dort bekommt der Bot einen eng begrenzten Token, und
die Organisation erzwingt 2FA, Token-Freigabe und -Laufzeit. Option c spart den Transfer, braucht
aber einen gröberen Classic Token.

(E2 und E3 stehen in ADR 0004.)
