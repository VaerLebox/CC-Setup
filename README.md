# CC-Setup

Eine Entwicklungsumgebung, in der spezialisierte Claude-Code-Agenten Heimprojekte bauen.
Du sprichst nur mit dem **Moderator**. Er versteht, was du willst, schreibt daraus GitHub-Issues,
verteilt die Arbeit an Spezialisten (Backend, Frontend, Mobile, Tests, Security, Review, DevOps)
und meldet dir das Ergebnis. Ein Pull Request wird nur dann automatisch gemerged, wenn alle
Prüfungen grün sind.

## Ablauf

1. Du beschreibst im Chat, was du möchtest.
2. Der Moderator schreibt Issues mit prüfbaren Akzeptanzkriterien.
3. Spezialisten-Agenten setzen sie auf eigenen Branches um, mit Tests.
4. Jeder PR durchläuft: Format, Lint, Typen, Tests (≥ 80 % Abdeckung), Build unter Linux und
   Windows, CodeQL, Geheimnis-Suche, Abhängigkeits-Prüfung und ein KI-Review.
5. Sind alle Prüfungen grün, merged GitHub automatisch. Sonst geht der PR zurück an den Agenten.

## Loslegen

Einmalige Einrichtung: siehe [docs/einrichtung.md](docs/einrichtung.md). Danach im Repo-Ordner:

```sh
claude
```

## Moderator vom Handy erreichen (Discord)

Damit sprichst du vom Handy aus mit dem Moderator, solange auf dem PC eine Kanal-Sitzung läuft.
Hintergrund und Risiken: [Bedrohungsmodell](docs/threat-models/discord-channel.md). Wichtig: Wer
über Discord schreiben darf, steuert deinen PC. Darum ist alles unten Pflicht, nicht optional.

**Einrichtung (einmalig, Reihenfolge einhalten)**

1. **Bun installieren** (das Plugin braucht es). In WSL/Linux zuerst `sudo apt install unzip`
   (ohne `unzip` klappt die Installation nicht), dann den Befehl von
   <https://bun.com/docs/installation> ausführen: `curl -fsSL https://bun.com/install | bash`.
   Danach das Terminal ganz schließen und neu öffnen, damit Bun im PATH gefunden wird, und
   `bun --version` prüfen.
2. **Discord-Konto absichern:** Zwei-Faktor-Schutz einschalten (Einstellungen > Konto).
3. **Privaten Server anlegen**, auf dem nur du Mitglied bist (niemand einladen).
4. **Bot anlegen** im [Developer Portal](https://discord.com/developers/applications): New
   Application, im Bereich Bot den Schalter **Public Bot ausschalten**, **Message Content Intent**
   einschalten, **Reset Token** drücken und den Token kopieren (er ist ein Passwort).
5. **Bot auf deinen Server einladen:** OAuth2 > URL Generator, Scope `bot`, Rechte: View Channels,
   Send Messages, Send Messages in Threads, Read Message History, Add Reactions. Die URL öffnen.
6. **Deine Nutzer-ID ablegen:** `mkdir -p ~/.config/cc-setup`, dann `scripts/discord.env.example` nach
   `~/.config/cc-setup/discord.env` kopieren und die ID eintragen (Entwicklermodus in Discord an,
   Rechtsklick auf dich, Nutzer-ID kopieren). Die Kanal-ID kommt erst in Schritt 10.
7. **Plugin installieren:** `claude` starten, dann `/plugin install discord@claude-plugins-official`
   (Bereich: user), dann `claude` beenden. **Den Token nie in Claude eingeben** (kein
   `/discord:configure <token>`): alles, was du dort tippst, landet im Modellkontext. Lege die
   Datei stattdessen im normalen Terminal an: `mkdir -p -m 700 ~/.claude/channels/discord`, dann
   `install -m 600 /dev/null ~/.claude/channels/discord/.env` und mit einem Editor die Zeile
   `DISCORD_BOT_TOKEN=<token>` eintragen. Dort liegt der Token, sonst nirgends.
8. **Rechte prüfen:** `ls -ld ~/.claude/channels/discord` muss `drwx------` zeigen, die `.env`
   `-rw-------` (sonst `chmod 700` bzw. `chmod 600`).
9. **Koppeln:** `claude --channels plugin:discord@claude-plugins-official` starten, dem Bot per
   Direktnachricht schreiben, dann in Claude `/discord:access pair <code>` und **sofort**
   `/discord:access policy allowlist`. Das Pairing-Fenster so kurz wie möglich halten: erst starten,
   wenn du am Handy bereit bist, und gleich danach die Richtlinie setzen.
10. **Kanal-ID eintragen (Pflicht):** Ohne gültige `DISCORD_DM_CHANNEL_ID` sperrt der Guard alle
    Discord-Werkzeuge. Die ID gibt es erst jetzt, weil die Direktnachricht mit dem Bot erst nach
    dem Koppeln existiert: In Discord die DM mit dem Bot öffnen, Rechtsklick auf die Unterhaltung
    in der Liste links, "Kanal-ID kopieren". In `~/.config/cc-setup/discord.env` die Zeile
    `DISCORD_DM_CHANNEL_ID=` entkommentieren und die ID eintragen.
11. **Prüfen (Pflicht, nicht überspringen):** `pnpm discord:check` muss "OK" melden. Erst dann
    gilt die Einrichtung als sicher.

**Täglicher Start:** `pnpm discord` (statt `claude`), immer in WSL, nicht in PowerShell. Das Skript startet nur, wenn die Prüfung
besteht, und lässt nur eine Kanal-Sitzung gleichzeitig zu. Es nutzt nie
`--dangerously-skip-permissions`, `--dangerously-load-development-channels` oder `bypassPermissions`.

**So nutzt du es:** Der Moderator schreibt von sich aus nur dann auf Discord, wenn du vorher
sagst, dass du unterwegs bist. Schreibst du selbst über Discord, antwortet er dort. Wieder am PC
endet das.

**Was über Discord geht und was nicht**

- Nur das Gespräch mit dem Moderator: Rückfragen, Status, kurze Antworten von dir. Keine Dateien,
  Diffs, Logs, Kundendaten oder Geheimnisse (Discord liest mit; dass nur Kurztext nach Discord geht, setzt erst der Guard aus #254 technisch durch).
- Freigaben (Allow/Deny) per Handy sind erlaubt. **Vor "Allow" immer "See more" öffnen** und lesen.
  Die Vorschau selbst geht dafür über Discord.
- Projektvertrauen und MCP-Zustimmung kommen nie per Handy, nur am PC.
- Verbotene Befehle bleiben verboten (`deny`-Regeln und Wächter gelten unverändert).
- Geschützte Änderungen (`.claude/`, `.github/`, `CLAUDE.md`, `SECURITY.md`, `LICENSE`) gelten nur
  nach dem Erlaubnis-Dialog. Ein Chattext wie "ja, mach" reicht nie.
- Bildschirmsperre am Handy ist wichtig: Wer es entsperrt in der Hand hat, kann freigeben.

**Token-Wechsel bei Verdacht:** im Developer Portal **Reset Token**, dann die Zeile `DISCORD_BOT_TOKEN=` in `~/.claude/channels/discord/.env` im Editor ersetzen (nicht in
Claude eingeben), danach `pnpm discord:check`. Alten Token nie weitergeben.

**Herkunft und Updates des Plugins:** Das Plugin `discord@claude-plugins-official` kommt aus dem
offiziellen Anthropic-Marketplace (<https://github.com/anthropics/claude-plugins-official>). Ein
Update bringt fremden Code, der mit deinen Rechten läuft. Nach **jedem** Plugin-Update
`pnpm discord:check` ausführen. Keine anderen Plugins mit `--channels` starten.

## Aufbau

| Ordner               | Inhalt                                                    |
| -------------------- | --------------------------------------------------------- |
| `.claude/agents/`    | Moderator und Spezialisten-Agenten                        |
| `.claude/hooks/`     | Sicherheits-Wächter, Formatierer, Prüfung vor "fertig"    |
| `.github/workflows/` | CI, Sicherheits-Scans, KI-Review                          |
| `apps/`              | Anwendungen (PC-Dienst, Web, Handy-App)                   |
| `packages/shared/`   | gemeinsamer Code                                          |
| `docs/`              | Einrichtung, Architekturentscheidungen, Bedrohungsmodelle |

Mehr zum Zusammenspiel: [docs/arbeitsweise.md](docs/arbeitsweise.md).
