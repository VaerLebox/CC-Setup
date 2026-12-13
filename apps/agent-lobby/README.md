# Agenten-Lobby (Desktop-App)

Kleines rahmenloses Fenster (Tauri 2 + React), immer im Vordergrund, das zeigt, wer gerade
arbeitet, und bei Erlaubnis oder Rückfrage einmal einen Ton spielt. Grundlage:
`docs/adr/0007-agent-lobby.md`, `docs/threat-models/agent-lobby.md`, Issue #160.

## Installieren und starten (für Marc)

Einmalig nach dem Merge, jeweils im CC-Setup-Ordner:

1. **Installieren:** in WSL `pnpm lobby:install`. Das Skript holt die fertige Lobby aus dem
   letzten grünen CI-Lauf auf `main`, prüft sie und legt sie unter
   `%LOCALAPPDATA%\ClaudeAgents\lobby\` ab (`version.txt` zeigt Lauf und Commit). Dieselbe
   Zeile aktualisiert die Lobby später; vorher die Lobby beenden. Meldet es „gh nicht
   angemeldet“, zuerst die Anmeldung von `gh` in WSL prüfen.
2. **Verknüpfung anlegen:** `scripts/install-dashboard-shortcuts.ps1` in PowerShell ausführen
   (siehe `apps/agent-dashboard/README.md`). Es entsteht „Agenten-Lobby“ auf dem Desktop; die
   anderen Verknüpfungen bleiben.

Starten: Doppelklick auf „Agenten-Lobby“. Das startet bei Bedarf den Dashboard-Dienst in WSL
und danach die Lobby. Ein zweiter Doppelklick startet keine zweite Lobby. Fehlt die Lobby,
erscheint der Hinweis, `pnpm lobby:install` auszuführen.

- **Verstecken / zurückholen:** die Knöpfe × und − in der schmalen Spalte rechts; − minimiert das Fenster;
  zurückholen über die Taskleiste.
- **Lautstärke:** Windows-Lautstärkemixer (Rechtsklick auf den Lautsprecher, „Lautstärkemixer“),
  Regler von `agent-lobby.exe`.
- **Beenden:** Schließen über den ×-Knopf oben rechts. Das Fenster hat keine Kopfzeile; ziehen lässt es sich
  an freien Flächen. Die Größe lässt sich per Rand oder
  Ecke ziehen (Mindestgröße 320×240); sie wird nicht gemerkt. Der
  Dashboard-Dienst läuft weiter; beenden mit der Verknüpfung „Claude Agents beenden“.

## Anzeige

Jeder Agent ist das nachgebaute Claude-Code-Maskottchen als Inline-Pixel-SVG, je Agent in
fester Farbe (Tabelle in `display.ts`, unbekannte Namen grau). Wer auf dich wartet (Erlaubnis,
Rückfrage), steht oben und trägt ein rotes „!“-Abzeichen an der Figur. Der Moderator steht immer
ganz oben, nie in der Reihe der nicht arbeitenden Agenten; ohne Sitzung zeigt er „schläft…“.
Hinweis: Die Figur wird in ganzzahligem Maßstab gezeichnet. Bei Windows-Anzeigeskalierung von
125 % oder 150 % kann sie dadurch leicht weich wirken, weil ein Bildpunkt nicht genau auf einen
Bildschirmpunkt fällt; bei 100 % und 200 % ist sie gestochen scharf.

## Fragen-Board (Alarm „wartet auf dich“)

Der Alarm (orange mit Ausrufezeichen, Ton) hängt am Fragen-Board der Moderator-Sitzung, nicht an
Vermutungen. Der Moderator legt offene Fragen an Marc auf das Board und nimmt sie herunter, wenn
Marc geantwortet hat:

```
node scripts/lobby-board.mjs add <id> "<kurztext>"   # id: A-Z a-z 0-9 _ -, höchstens 24 Zeichen; Text höchstens 60 Zeichen
node scripts/lobby-board.mjs done <id>
node scripts/lobby-board.mjs list
node scripts/lobby-board.mjs clear
```

Die Sitzung erkennt das Kommando selbst (`CLAUDE_CODE_SESSION_ID`). Solange das Board einen Eintrag
hat (höchstens 4 h alt), steht der Alarm-Stil; der Text zeigt „wartet auf dich“ (ohne Eintrag nur „wartet“), sonst weiter, was der Moderator tut. Der
Ton erklingt nur bei einer neuen Eintrags-ID. Erlaubnis-Abfragen alarmieren unverändert direkt.
Siehe ADR 0009 (Nachtrag) und das Bedrohungsmodell.

## Aufbau

- `src/` – Oberfläche und Logik (TypeScript, getestet mit Vitest): strenge Prüfung der
  Antwort (`validate.ts`), Ton-Regel `needsAttention` (`attention.ts`), feste Anzeigetabellen
  (`display.ts`), Abfrageschleife (`controller.ts`), Tauri-Zugriff (`tauri.ts`).
- `src-tauri/` – Rust-Hülle: Fensterkonfiguration, genau eine Capability, zwei Befehle:
  `fetch_lobby` (bedingte Abfrage mit ETag/304 gegen `127.0.0.1:4317`) und `play_alert`
  (eingebettete WAV per `PlaySoundW`, höchstens alle 5 s).
- App-Icon: `src-tauri/icons/icon.ico` zeigt das Maskottchen und wird aus `src/mascot-pixels.json`
  (gemeinsame Quelle mit `Mascot.tsx`) erzeugt: `node scripts/generate-icon.mjs`. Nach einem Update
  `pnpm lobby:install` und `scripts/install-dashboard-shortcuts.cmd` erneut ausführen. Zeigt Windows
  kurz noch das alte Symbol, liegt das am Icon-Cache; Verknüpfung neu anlegen oder neu anmelden.
- Die App speichert nichts (kein `localStorage`, keine Dateien).

## Befehle

| Zweck                        | Befehl                                              |
| ---------------------------- | --------------------------------------------------- |
| Oberfläche bauen (ohne Rust) | `pnpm --filter @cc-setup/agent-lobby build`         |
| Tests / Abdeckung            | `pnpm --filter @cc-setup/agent-lobby test:coverage` |
| App bauen (Windows, Rust)    | siehe Abschnitt „Windows-Build in CI“               |

`pnpm verify` baut nur die Oberfläche; Rust wird dafür nicht gebraucht.

## Windows-Build in CI (Job `lobby-windows`, #161)

- Läuft auf `windows-latest` bei jedem PR und Push; `ci-ok` wartet darauf. Schritte:
  `cargo fmt --check`, `cargo clippy -D warnings`, `cargo audit` (Version 0.23.0, Befunde
  brechen den Job), `tauri build --no-bundle -- --locked`. Rust 1.100.1 ist in
  `src-tauri/rust-toolchain.toml` und im Workflow gepinnt, Abhängigkeiten über `Cargo.lock`.
- Dependabot hebt die Rust-Version nicht an (`rust-toolchain.toml` und `ci.yml`); das geschieht
  manuell, beide Stellen gemeinsam.
- `cargo audit --deny warnings`: auch „unmaintained“, „unsound“ und „yanked“ brechen den Job.
  Es gibt keine Ausnahmen.
- Nur bei `push` auf `main` entsteht das Artefakt `agent-lobby` (`agent-lobby.exe` und
  `agent-lobby.exe.sha256`, 30 Tage). PR-Läufe laden nie eine `.exe` hoch.
- Die `.sha256` schützt nur gegen Übertragungsfehler. Die Echtheit kommt aus dem Branch-Schutz
  und den Reviews von `main`; installiert wird nur ein Artefakt aus einem `main`-Lauf.
- Laufzeit: Zeitlimit 45 Minuten; der erste Lauf ohne Cache dauert deutlich länger als
  spätere Läufe mit Rust-Cache. Gemessene Werte nach dem ersten grünen Lauf hier eintragen.

## Leistung im Leerlauf (Messkriterium)

Richtwert: im Mittel **CPU ≤ 0,5 %** über 60 s und **Arbeitsspeicher ≤ 150 MB** (alle
Prozesse der App zusammen, auch `msedgewebview2.exe`). Messung auf Marcs PC im Task-Manager
(Reiter „Details“, Prozesse `agent-lobby.exe` und die zugehörigen WebView2-Prozesse), Dienst
läuft, kein Agent aktiv, Fenster sichtbar; danach nochmals minimiert. Gemessene Werte:
_noch nicht gemessen_ (erst nach dem Windows-Build aus #161).

Dafür gilt: Abfrage jede Sekunde (minimiert alle 5 s), `304` → nichts parsen, nichts
zeichnen; Zustand wird nur gesetzt, wenn sich die Antwort ohne `generatedAt` ändert; keine
Animationen, keine Übergänge, kein `requestAnimationFrame` (Tests: `no-animation.test.ts`,
`controller.test.ts`). Hinweis: „minimiert“ erkennt die App über `document.hidden`; ob
WebView2 das bei minimiertem Fenster meldet, ist auf Marcs PC zu prüfen.
