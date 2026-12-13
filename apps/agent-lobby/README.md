# Agenten-Lobby (Desktop-App)

Kleines rahmenloses Fenster (Tauri 2 + React), immer im Vordergrund, das zeigt, wer gerade
arbeitet, und bei Erlaubnis oder Rückfrage einmal einen Ton spielt. Grundlage:
`docs/adr/0007-agent-lobby.md`, `docs/threat-models/agent-lobby.md`, Issue #160.

## Aufbau

- `src/` – Oberfläche und Logik (TypeScript, getestet mit Vitest): strenge Prüfung der
  Antwort (`validate.ts`), Ton-Regel `needsAttention` (`attention.ts`), feste Anzeigetabellen
  (`display.ts`), Abfrageschleife (`controller.ts`), Tauri-Zugriff (`tauri.ts`).
- `src-tauri/` – Rust-Hülle: Fensterkonfiguration, genau eine Capability, zwei Befehle:
  `fetch_lobby` (bedingte Abfrage mit ETag/304 gegen `127.0.0.1:4317`) und `play_alert`
  (eingebettete WAV per `PlaySoundW`, höchstens alle 5 s).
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
