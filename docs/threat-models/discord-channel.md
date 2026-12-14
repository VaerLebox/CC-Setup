# Bedrohungsmodell: Handy-Zugriff über Discord-Channel

- Stand: 2026-12-14, Issue: #251
- Grundlage: offizielle Doku „Channels“ und „Channels reference“ (code.claude.com), Quelltext des
  offiziellen Plugins `discord@claude-plugins-official` (`server.ts`, `ACCESS.md`, Stand Commit
  `c976f697a0dd`). Kein Eigenbau.
- Version: installiert ist Claude Code 2.1.346. Nötig sind ≥ 2.1.211 (Bereinigung der
  Relay-Texte) und ≥ 2.1.234 (Relay nur an registrierte Channels, Maskierung von Zugangsdaten).
  Erfüllt. Weitere Voraussetzungen: Anmeldung über claude.ai oder Console (nicht Bedrock o. Ä.),
  Feature-Flags nicht abgeschaltet (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` ist nicht gesetzt),
  Bun in WSL (derzeit nicht installiert).
- Methode: STRIDE. Schweregrad = Einschätzung **vor** den Gegenmaßnahmen.

## Kurzfassung (für Marc)

1. **Wer Discord-Nachrichten schicken darf, steuert deinen PC.** Nur dein Discord-Konto kommt auf
   die Liste; der Bot ist privat und sitzt allein auf einem Server, auf dem nur du bist.
2. **Freigaben per Handy sind echte Freigaben.** Jeder auf der Liste kann Befehle erlauben. Darum
   genau ein Eintrag (du), Zwei-Faktor-Schutz für dein Discord-Konto, und vor „Allow“ „See more“ lesen.
3. **Der Bot-Schlüssel (Token) ist ein Geheimnis.** Er liegt nur in `~/.claude/channels/discord/.env`
   (nur für dich lesbar), nie im Repo; Agenten dürfen ihn nicht lesen.
4. **Discord ist ein fremder Cloud-Dienst.** Was dorthin geht, liest Discord mit. Es gehen nur kurze
   Fragen und Statusmeldungen raus, keine Dateien, kein Code, keine Geheimnisse.
5. **Untergeschobene Anweisungen** (aus Issues, Webseiten, Nachrichten) dürfen weder die Liste ändern
   noch Dateien nach Discord schicken. Das sperren feste Regeln, nicht nur Anweisungen an die KI.

## Systemüberblick und Vertrauensgrenzen

```text
 Handy (Discord-App, Marcs Konto) ──▶ Discord-Cloud ◀── Bot-Gateway (Token) ──┐
                                                                              │ WSL2, Benutzer marc
 claude --channels plugin:discord@… (Moderator-Sitzung) ◀─stdio─▶ server.ts (Bun)
   │ <channel source="discord" user_id=…> Text                │ ~/.claude/channels/discord/
   │ reply/react/edit/fetch_messages/download_attachment      │   .env (Token), access.json, inbox/
   │ Erlaubnis-Dialog ──permission_request──▶ DM mit Buttons (Allow/Deny/See more)
```

- **TB1 Discord ↔ Plugin:** alles Eingehende ist fremd, bis `gate()` den Absender (User-Snowflake)
  gegen `allowFrom` prüft. Unbekannte DMs: bei `pairing` Code-Antwort, bei `allowlist` stilles Verwerfen.
- **TB2 Plugin ↔ Sitzung:** Nachrichten landen als Text im Modell-Kontext (Prompt-Injection-Fläche).
  Freigabe-Antworten (`yes abcde`, Buttons) gehen an Claude Code, nicht ans Modell.
- **TB3 Sitzung ↔ Discord (ausgehend):** `reply` mit Text und beliebigen Dateipfaden; das Plugin
  sperrt nur seinen eigenen Zustandsordner (`assertSendable`).
- **TB4 Plugin-Lieferkette:** Plugin aus dem offiziellen Marketplace, `bun install` beim Start.

## Werte und Angreifer

Werte: Kontrolle über die Moderator-Sitzung (Dateien, Shell, Git, `gh`); Freigabe-Entscheidungen;
Bot-Token; `access.json` (wer rein darf); Inhalte von Repo, `.env`-Dateien, SSH-/gh-Zugängen;
Vertraulichkeit dessen, was nach Discord geht.

Angreifer: (A1) fremde Discord-Nutzer, die den Bot finden oder einen gemeinsamen Server teilen;
(A2) Übernahme von Marcs Discord-Konto oder seines entsperrten Handys; (A3) wer den Bot-Token
erbeutet; (A4) Prompt-Injection über Issues, PRs, Webseiten oder weitergeleitete Texte;
(A5) Discord selbst als Datenempfänger; (A6) manipuliertes Plugin-Update oder npm-Abhängigkeit.

## Bedrohungen (STRIDE)

| ID  | Kat. | Bedrohung                                                                                                                                | Schwere  |
| --- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| S-1 | S    | A1 schreibt dem Bot; bleibt `dmPolicy` auf `pairing`, bekommt er Codes und kann durch Social Engineering gekoppelt werden.               | hoch     |
| S-2 | S    | Ein freigeschalteter Server-Kanal (`groups`): jedes Mitglied kann Text einspeisen; der Text-Pfad `yes <id>` gilt dort auch als Freigabe. | kritisch |
| S-3 | S    | A2: wer Marcs Discord-Konto/Handy hat, steuert die Sitzung und erteilt Freigaben.                                                        | hoch     |
| S-4 | S    | A3: mit dem Token kann ein Angreifer als Bot auftreten (gefälschte Rückfragen, Phishing) und Marcs Antworten mitlesen.                   | hoch     |
| T-1 | T    | A4 bringt die Sitzung dazu, `access.json` zu ändern, `/discord:access pair` auszuführen oder `DISCORD_ACCESS_MODE` umzustellen.          | kritisch |
| T-2 | T    | Freigabe per Handy ohne Details („Permission: Bash“) wird blind bestätigt; Freigabe-ID könnte bei Kollision falsch zugeordnet werden.    | mittel   |
| T-3 | T    | Zwei Sitzungen mit demselben Token: beide empfangen dieselben Nachrichten, Antworten landen in der falschen Sitzung.                     | mittel   |
| R-1 | R    | Fernfreigaben sind nicht von lokalen unterscheidbar; später unklar, wer was erlaubt hat.                                                 | niedrig  |
| I-1 | I    | A4 lässt `reply` mit `files: ["~/.ssh/id_ed25519", "…/.env"]` oder Inhalt im Text aufrufen: Abfluss nach Discord.                        | kritisch |
| I-2 | I    | „See more“ schickt Befehle und Dateiinhalte (`input_preview`) an Discord; Geheimnisse ohne erkennbares Präfix werden nicht maskiert.     | mittel   |
| I-3 | I    | Agenten lesen den Token (`~/.claude/channels/discord/.env` liegt außerhalb des Repos; `Read(**/.env)`-Regeln greifen dort ggf. nicht).   | hoch     |
| I-4 | I    | Rückfragen enthalten Code, Kundendaten (n8n-Kontaktformular) oder interne Pfade und liegen dauerhaft bei Discord.                        | mittel   |
| D-1 | D    | Spam an den Bot füllt den Kontext; große Anhänge füllen `inbox/`.                                                                        | niedrig  |
| E-1 | E    | Unterauftrags-Agenten (Worktrees) erben die Discord-Werkzeuge und schicken eigenständig Nachrichten/Dateien.                             | mittel   |
| E-2 | E    | Kanal-Sitzung mit `--dangerously-skip-permissions` oder abgeschwächten Regeln: Discord-Text wird direkt zu Shell-Befehlen.               | kritisch |
| E-3 | E    | A6: Plugin-Update oder neue npm-Version (`^`-Bereiche, `bun install` beim Start) bringt fremden Code mit Marcs Rechten.                  | mittel   |

Hinweis zu S-2: Das Plugin schickt Freigabe-Abfragen nur an DMs aus `allowFrom`, die Buttons prüfen
`allowFrom`. Der Text-Pfad `yes <id>` prüft aber nur `gate()`, und das lässt in freigeschalteten
Kanälen jedes Mitglied durch. Die ID (5 Buchstaben) müsste erraten werden, das Risiko entfällt
vollständig, wenn `groups` leer bleibt.

## Gegenmaßnahmen als Akzeptanzkriterien

Zugang (S-1, S-2, S-3):

- [ ] **AK-1** Ein Prüfskript (`scripts/discord-access-check.mjs`, mit Tests) liest `access.json` und
      schlägt fehl, außer: `dmPolicy === "allowlist"`, `allowFrom` hat genau einen Eintrag (Marcs
      Snowflake aus `~/.config/cc-setup/discord.env`, nicht aus dem Repo), `groups` ist `{}`,
      `pending` ist leer, `mentionPatterns` fehlt. Das Startskript (AK-11) bricht bei Fehler ab.
- [ ] **AK-2** Anleitung (README): „Public Bot“ im Developer Portal aus; Bot nur auf einem privaten
      Server, auf dem Marc einziges Mitglied ist; Zwei-Faktor-Schutz für Marcs Discord-Konto an;
      nach der Kopplung sofort `/discord:access policy allowlist`.

Manipulation durch Injection (T-1, I-1, I-3, E-1):

- [ ] **AK-3** Erlaubnisregeln (`.claude/settings.json`, braucht Marcs Freigabe) verbieten:
      `Read`/`Edit`/`Write` auf `~/.claude/channels/**`, den Skill `discord:access` sowie
      `mcp__plugin_discord_discord__download_attachment` und `…__create_thread`. Test in
      `settings.test.mjs` prüft die Einträge.
- [ ] **AK-4** `guard-rules.mjs` verweigert Bash-Befehle, die `.claude/channels` oder
      `DISCORD_ACCESS_MODE`/`DISCORD_STATE_DIR`/`DISCORD_BOT_TOKEN` enthalten. Tests mit
      `cat`, `echo >`, `cp`, `sed -i`, `jq` auf `access.json` bzw. `.env`.
- [ ] **AK-5** Der Guard-Hook greift auch für `mcp__plugin_discord_discord__.*` und verweigert:
      `reply` mit nicht leerem `files`; jeden Discord-Aufruf mit `agent_type` ≠ `moderator`;
      `reply`/`edit_message`/`react`, deren `chat_id` nicht die DM-ID aus
      `~/.config/cc-setup/discord.env` ist; `reply`-Text über 1500 Zeichen. Je Regel ein Test.

Freigaben per Handy (T-2, E-2, R-1):

- [ ] **AK-6** Doku legt fest: Fernfreigabe ist erlaubt; vor „Allow“ immer „See more“; Projekt-
      vertrauen und MCP-Zustimmung kommen nicht per Relay (nur am PC). `deny`-Regeln und
      Guard-`deny` gelten unverändert (manueller Test: verbotener Befehl in Kanal-Sitzung bleibt
      gesperrt, ohne dass eine Discord-Abfrage kommt). Prüfungen werden nicht abgeschwächt.
- [ ] **AK-7** Startskript startet nie mit `--dangerously-skip-permissions`,
      `--dangerously-load-development-channels` oder `--permission-mode bypassPermissions`
      (Test prüft die Befehlszeile); `defaultMode` bleibt wie im Repo.
- [ ] **AK-8** Chat-Text von Discord gilt nicht als Zustimmung zu geschützten Änderungen; die
      Moderator-Anweisungen sagen das ausdrücklich (Zustimmung nur über den Erlaubnis-Dialog).

Geheimnis und Datenabfluss (S-4, I-2, I-4):

- [ ] **AK-9** Token nur in `~/.claude/channels/discord/.env` (Ordner 0700, Datei 0600, Prüfskript
      kontrolliert die Rechte); `.env.example`-Vorlage bzw. README ohne echte Werte; Secret-Scan
      in CI bleibt aktiv. README beschreibt Token-Wechsel („Reset Token“) bei Verdacht.
- [ ] **AK-10** Ausgehende Discord-Nachrichten: nur Rückfragen und Status, höchstens kurze
      Zusammenfassungen; keine Dateiinhalte, Diffs, Logs, Kundendaten, Geheimnisse (Moderator-
      Anweisung). Die Board-Anbindung schickt nur den Board-Kurztext (≤ 60 Zeichen, festes Zeichenset).

Betrieb (T-3, D-1, E-3):

- [ ] **AK-11** Ein Startskript startet genau eine Kanal-Sitzung (Sperrdatei; zweiter Start bricht ab,
      Test). Discord-Werkzeuge stehen nicht auf der `allow`-Liste außer `reply`/`react`/`edit_message`.
- [ ] **AK-12** README nennt Plugin-Herkunft (`claude-plugins-official`) und dass Updates fremden
      Code bringen; nach einem Plugin-Update wird AK-1 erneut ausgeführt. Keine anderen Plugins
      mit `--channels`.

## Restrisiken

- Discord speichert alle Nachrichten unverschlüsselt (kein Ende-zu-Ende-Schutz); akzeptiert für
  kurze Rückfragen ohne vertrauliche Inhalte.
- Wer Marcs entsperrtes Handy hat, kann freigeben. Bildschirmsperre ist Marcs Verantwortung.
- Research Preview: Protokoll und Flags können sich ändern; bei Claude-Code-Updates AK-6 und AK-7
  erneut prüfen. Die Kanalmeldung erscheint im Modell-Kontext als Text: Auch Marcs eigene
  Nachrichten werden wie Anweisungen behandelt, darum gelten AK-3 bis AK-5 auch gegen Fehler.
