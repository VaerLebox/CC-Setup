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
| App bauen (Windows, Rust)    | folgt in #161 (CI, `tauri build --no-bundle`)       |

`pnpm verify` baut nur die Oberfläche; Rust wird dafür nicht gebraucht.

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
