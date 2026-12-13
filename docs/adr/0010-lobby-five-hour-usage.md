# 0010 – Lobby: 5-Stunden-Nutzung in Prozent unten rechts

- Status: vorgeschlagen
- Datum: 2026-12-13
- Issue: #222
- Ergänzt ADR 0007 (Datenweg, Abschnitt 2) und ADR 0009. Alles dort Entschiedene gilt weiter.
  Bedrohungsmodell: `docs/threat-models/agent-lobby.md`.
- Geprüft gegen: Statuszeilen-Doku code.claude.com/docs/en/statusline (Stand 2026-12-13),
  installiert: Claude Code 2.1.346.

## Kurzfassung (für Marc)

- Claude Code verrät die 5-Stunden-Nutzung **nur der Statuszeile** (der Zeile unten im
  Terminal), nicht den Hooks. Deshalb kommt ein kleines Statuszeilen-Skript dazu. Es zeigt im
  Terminal „5h 23 %“ und legt dieselben zwei Zahlen (Prozent, Reset-Zeitpunkt) in eine winzige
  Datei im Lobby-Ordner.
- Der Dashboard-Dienst liest die Datei mit, prüft sie und schickt den Wert im Lobby-Snapshot mit.
  Nach dem Reset-Zeitpunkt wird der Wert verworfen.
- Die Lobby zeigt unten rechts klein „5h 23 %“; beim Darüberfahren die Reset-Uhrzeit. Fehlt der
  Wert, steht dort nichts.
- Einmalig nötig: Eintrag `statusLine` in der geschützten `.claude/settings.json` (deine Freigabe).

## Kontext

- Statuszeilen-Befehl bekommt JSON auf stdin, darin `rate_limits.five_hour.used_percentage`
  (0–100) und `rate_limits.five_hour.resets_at` (Unix-Epoch-Sekunden). Laut Doku nur für
  Pro/Max/Ultra-Abos, erst nach der ersten API-Antwort der Sitzung, und Claude Code lässt das
  Fenster nach `resets_at` weg. Hooks bekommen diese Werte nicht.
- Die Statuszeile läuft bei jeder neuen Assistenten-Nachricht, nach `/compact`, bei Wechsel des
  Rechte-Modus und wenn `resets_at` erreicht ist; Entprellung 300 ms. Ein laufendes Skript wird
  **abgebrochen**, wenn das nächste Update kommt. Sie läuft nur in vertrauten Ordnern und ist bei
  `disableAllHooks` aus.
- Die Statuszeile ersetzt die bisherige leere Zeile: Was das Skript ausgibt, steht im Terminal.
  Auf Benutzerebene (`~/.claude/settings.json`) ist heute keine `statusLine` eingetragen.
- Der Dienst liest den Lobby-Ordner nur neu, wenn sich dessen Änderungszeit ändert (ADR 0007).
  Jedes Umbenennen im Ordner löst also ein Neulesen von bis zu 50 Dateien aus.

## Entscheidung

### 1. Statuszeilen-Skript `.claude/hooks/lobby-statusline.mjs`

- Liegt neben `lobby-event.mjs` (geschützt, nur Node-Bordmittel, läuft automatisch in
  `pnpm test:hooks`). Gemeinsame Hilfen (Ordner anlegen `0700`, atomar schreiben mit
  `.tmp-`-Datei, `O_EXCL`, `O_NOFOLLOW`, `0600`, dann `rename`) dürfen aus `lobby-event.mjs`
  übernommen oder in ein kleines gemeinsames Modul unter `.claude/hooks/` gezogen werden.
- Ablauf: stdin lesen (höchstens 64 KiB, Abbruch ohne Schreiben nach 1 s), JSON parsen, **nur**
  `rate_limits.five_hour.used_percentage` und `.resets_at` übernehmen. Gültig ist:
  `used_percentage` endliche Zahl in `[0, 100]`, `resets_at` ganze Zahl (Epoch-Sekunden) mit
  `now < resets_at ≤ now + 5 h + 60 s`. Prozent wird auf eine ganze Zahl gerundet (`Math.round`).
- Schreiben nur bei gültigen Werten und nur, wenn sich der Inhalt gegenüber der vorhandenen Datei
  ändert (Datei ≤ 1 KiB mit `O_NOFOLLOW` lesen und Text vergleichen). So ändert sich der Ordner
  nur bei echten Prozentsprüngen, nicht bei jeder Nachricht.
- Fehlen oder Ungültigkeit: nichts schreiben, nichts löschen (der Dienst verwirft alte Werte
  selbst, siehe 3).
- Ausgabe auf stdout, genau eine Zeile, nur aus den geprüften Zahlen gebaut (keine Texte aus
  stdin, damit keine Terminal-Steuerzeichen durchrutschen): `5h 23 %`; ohne gültigen Wert `5h –`.
- Exit-Code immer 0; Fehler beim Schreiben ändern die Ausgabe nicht. Abbruch mitten im Schreiben
  hinterlässt höchstens eine `.tmp-`-Datei; die räumt die 24-h-Alterung des Lobby-Hooks auf
  (Muster `TEMP_FILE` gibt es schon).
- Registrierung in `.claude/settings.json` (geschützt):

  ```json
  "statusLine": {
    "type": "command",
    "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/lobby-statusline.mjs\""
  }
  ```

  Ohne `refreshInterval` (kein Timer, Werte ändern sich nur mit Nachrichten). Ob
  `$CLAUDE_PROJECT_DIR` in der Statuszeile gesetzt ist, ist **nicht dokumentiert**; das
  Umsetzungs-Issue prüft es mit der installierten Version und hält das Ergebnis im PR fest. Ist
  es nicht gesetzt, wird ein relativer Pfad zum Startordner verwendet
  (`node .claude/hooks/lobby-statusline.mjs`), nie ein Pfad aus dem stdin-JSON (Eingabe von
  außen).

### 2. Datei `usage-5h.json` im Lobby-Ordner

- Ort: derselbe Ordner wie ADR 0007 (`${XDG_STATE_HOME:-$HOME/.local/state}/cc-setup/lobby/`),
  fester Name `usage-5h.json`, `0600`, ≤ 1 KiB. Eine Datei für alle Sitzungen (alle gehören zu
  Marcs Konto, der neueste Wert gewinnt; atomares Ersetzen verhindert halbe Dateien).
- Format (genau diese Felder, keine weiteren):

  ```json
  { "v": 1, "fiveHourPercent": 23, "resetsAt": 1765630800 }
  ```

- Der Name passt bewusst **nicht** auf `MEMBER_FILE`; er wird gesondert gelesen.

### 3. Dienst und Snapshot

- `apps/agent-dashboard/src/server/lobby-source.ts` liest `usage-5h.json` im selben
  zwischengespeicherten Ordner-Durchlauf mit `readSmallFile` (gleiche Grenzen: reguläre Datei,
  kein Symlink, ≤ 1 KiB). Fehlt die Datei oder ist sie ungültig: kein `usage`, **kein**
  `SourceError` (Anzeige ist Beiwerk), nur Log-Kategorie `source error: lobby/usage` bei
  ungültigem Inhalt.
- Prüfung und Veralten in `packages/shared` (rein, uhrabhängig): `parseLobbyUsage(text, now)`
  liefert `null`, wenn JSON ungültig, `v !== 1`, zusätzliche Felder, `fiveHourPercent` keine ganze
  Zahl in `[0, 100]`, `resetsAt` keine ganze Zahl, `resetsAt * 1000 ≤ now` (veraltet) oder
  `resetsAt * 1000 > now + 5 h + 60 s` (unplausibel).
- `buildLobbySnapshot` bekommt einen optionalen vierten Parameter `usage` und setzt das Feld
  `usage` nur, wenn der Wert zum Zeitpunkt `now` noch gilt. Weil der Snapshot bei jeder Anfrage
  neu entsteht, verschwindet der Wert spätestens eine Sekunde nach dem Reset.
- `LOBBY_SNAPSHOT_VERSION` bleibt 1 (optionales Feld). Der ETag umfasst `usage` automatisch.

### 4. Anzeige in der Lobby

- `apps/agent-lobby/src/validate.ts`: `usage` ist optional; ist es vorhanden, aber ungültig
  (Prozent keine ganze Zahl 0–100, `resetsAt` kein ISO-Datum), wird **nur das Feld** verworfen,
  der restliche Snapshot bleibt gültig.
- Feste Ecke unten rechts, kleine Schrift, kein Einfluss auf das Layout der Mitglieder:
  Text `5h 23 %`; `title` und zugänglicher Name „5-Stunden-Nutzung 23 %, zurückgesetzt um
  14:30“ (Uhrzeit lokal, `de-DE`, Stunden:Minuten). Ohne `usage` wird das Element nicht gerendert.
- Keine Animation, kein eigener Timer, kein Ton, keine Farbschwelle (Nicht-Ziele in #222).

## Gemeinsame Typen (Vorschlag für `packages/shared`, kein Code)

```ts
// lobby-types.ts
export const LOBBY_USAGE_FILE = 'usage-5h.json';
export const LOBBY_USAGE_VERSION = 1;
/** Längstes plausibles Fenster bis zum Reset: 5 h plus 60 s Uhrenabweichung. */
export const LOBBY_USAGE_MAX_AHEAD_MS = 5 * 60 * 60_000 + 60_000;

/** Inhalt von usage-5h.json (vom Statuszeilen-Skript geschrieben). */
export interface LobbyUsageRecord {
  v: typeof LOBBY_USAGE_VERSION;
  /** Ganze Zahl 0–100 */
  fiveHourPercent: number;
  /** Unix-Epoch-Sekunden, ganze Zahl */
  resetsAt: number;
}

/** Im Snapshot, nur solange gültig. */
export interface LobbyUsage {
  fiveHourPercent: number;
  /** ISO-8601 */
  resetsAt: string;
}

interface LobbySnapshot {
  // … bisherige Felder …
  usage?: LobbyUsage;
}

// lobby.ts
export declare function parseLobbyUsage(text: string, now: Date): LobbyUsageRecord | null;
export declare function buildLobbySnapshot(
  records: readonly LobbyMemberRecord[],
  agents: readonly AgentInfo[],
  now: Date,
  usage?: LobbyUsageRecord | null,
): LobbySnapshot;
```

## Alternativen

- **Nutzung über eine API oder `~/.claude`-Dateien abfragen:** undokumentiert bzw. braucht
  Zugangsdaten; verworfen. Die Statuszeile ist der einzige dokumentierte Weg.
- **Wert in jede Sitzungsdatei schreiben** (`session-*.json`): mischt zwei Themen, würde das
  Schema aus ADR 0007 ändern und der Hook bekommt den Wert ohnehin nicht. Verworfen.
- **Rohwert (Kommazahl) speichern und erst in der Lobby runden:** jede Nachricht würde die Datei
  ändern und den Ordner-Cache des Dienstes leeren. Runden im Skript plus „nur bei Änderung
  schreiben“ hält die Last klein.
- **Datei bei fehlendem Wert löschen:** würde den Wert zu Sitzungsbeginn (vor der ersten
  Antwort) kurz verschwinden lassen; das Veralten über `resetsAt` im Dienst genügt.
- **`refreshInterval` setzen:** unnötiger Dauer-Timer; der Wert ändert sich nur mit Antworten.

## Folgen

- Positiv: Marc sieht die Nutzung ohne Terminal; keine neue Abhängigkeit, kein neuer Endpunkt.
- Negativ: Der Wert ist nur so aktuell wie die letzte Antwort in irgendeiner Sitzung; Nutzung
  über claude.ai im Browser taucht erst mit der nächsten Claude-Code-Antwort auf. Ohne Abo
  oder vor der ersten Antwort bleibt die Ecke leer. Die Statuszeile ersetzt die bisherige
  (leere) Zeile im Terminal.
- Sicherheit (gering): neue Eingabe von außen (stdin der Statuszeile, Datei im Lobby-Ordner).
  Nur zwei Zahlen werden übernommen, Größen begrenzt, Ausgabe nur aus geprüften Zahlen, Lesen
  ohne Symlinks. Das Bedrohungsmodell `agent-lobby.md` bekommt einen kurzen Abschnitt.

## Umsetzung

1. #223 – `packages/shared` (Typen, `parseLobbyUsage`, Snapshot-Feld), Dashboard-Dienst, Lobby-Anzeige
   – backend
2. #224 – Statuszeilen-Skript, `.claude/settings.json`, Bedrohungsmodell – geschützt, Marcs
   Freigabe – devops. Hängt ab von #223.
