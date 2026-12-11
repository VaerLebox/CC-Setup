# Agenten-Dashboard

Ein kleines Fenster auf deinem Windows-PC, das zeigt, woran die Claude-Agenten gerade arbeiten:
pro Agent die offenen Issues und Pull Requests samt Prüfstatus. Das Dashboard ist rein lesend: Es
startet, stoppt oder ändert nichts. Es läuft nur auf deinem Rechner und ist von außen nicht
erreichbar.

## Voraussetzungen

- Das Repo liegt in WSL (Ubuntu), Node läuft dort über nvm, und `pnpm install --frozen-lockfile`
  wurde einmal im Repo ausgeführt (siehe `docs/einrichtung.md`).
- In WSL ist `gh` angemeldet. Prüfen in einem WSL-Terminal: `gh auth status` muss „Logged in“
  melden. Das Dashboard nutzt diese Anmeldung, es speichert selbst kein Token.
- Microsoft Edge (auf Windows vorinstalliert).

## Start per Desktop-Verknüpfung (empfohlen)

Einmal einrichten:

1. Öffne im Windows-Explorer das Repo in WSL, z. B. über die Adresszeile
   `\\wsl$\Ubuntu\` oder `\\wsl.localhost\Ubuntu\` (beide Schreibweisen funktionieren; „Ubuntu“
   ist der Name deiner WSL-Distribution) und dann den Weg zu deinem Repo-Ordner `CC-Setup\scripts`.
2. Klicke die Datei `agent-dashboard.cmd` mit der **rechten** Maustaste an und wähle
   „Weitere Optionen anzeigen“ (Windows 11) → „Senden an“ → „Desktop (Verknüpfung erstellen)“.
   Alternativ: Datei mit der rechten Maustaste auf den Desktop ziehen und „Verknüpfung hier
   erstellen“ wählen.
3. **Wichtig: eine Verknüpfung anlegen, die Datei nicht kopieren.** Die Datei findet das Repo
   über ihren eigenen Ort; eine Kopie auf dem Desktop findet nichts und meldet das auch.
4. Optional: Verknüpfung umbenennen (z. B. „Agenten-Dashboard“).

Benutzen: Doppelklick auf die Verknüpfung.

- Läuft das Dashboard noch nicht, öffnet sich ein Fenster „Agent-Dashboard …“ (der Dienst) und
  danach das Dashboard-Fenster. Beim ersten Mal dauert der Aufbau etwas länger.
- Läuft es schon, wird nur das Dashboard-Fenster geöffnet. Es wird nie ein zweiter Dienst gestartet.
- Bricht der Dienst mit einem Fehler ab, bleibt sein Fenster offen und zeigt die Meldung
  („Taste drücken“ zum Schließen). Der Port ist fest 4317; `DASHBOARD_PORT` wird vom Start per
  Verknüpfung bewusst ignoriert.
- Der Dienst läuft nicht als root und installiert nie etwas selbst. Fehlt pnpm, steht der Befehl
  (`corepack enable pnpm`) in der Meldung; den führst du einmal selbst in WSL aus.
- Meldet Windows beim Start „UNC-Pfade werden nicht unterstützt“, ist das nur eine Warnung; die
  Datei wechselt selbst in ein Windows-Verzeichnis.
- Es gibt keinen Autostart mit Windows und es sind keine Administrator-Rechte nötig.

## Start per Befehl (Alternative)

In einem WSL-Terminal im Repo:

```
pnpm dashboard
```

Danach im Browser `http://127.0.0.1:4317/` öffnen (immer genau diese Zahlenadresse verwenden).

## Wichtig: Es läuft der Code deiner aktuellen Arbeitskopie

Das Dashboard führt den Code aus, der gerade im Repo-Ordner ausgecheckt ist. Steht dort nicht
`main`, sondern ein anderer Branch, erscheint im Dienst-Fenster eine **Warnung**. Wechsle dann zu
`main` (`git switch main`), wenn du dem Stand nicht traust.

## Was die Ampeln bedeuten

Die Ampel zeigt den Prüfstatus (Tests und Prüfungen) eines Pull Requests:

- **Grün**: alle Prüfungen bestanden.
- **Rot**: mindestens eine Prüfung ist fehlgeschlagen.
- **Gelb**: Prüfungen laufen noch.
- **Grau**: keine Prüfungen vorhanden (bei Issues immer grau).

Die Daten werden etwa alle 30 Sekunden aktualisiert; GitHub wird höchstens einmal pro Minute
gefragt. Meldet das Dashboard einen Fehler bei einer Datenquelle, bleiben die übrigen Daten sichtbar.

## Beenden

- Das Fenster „Agent-Dashboard …“ (der Dienst) schließen, oder dort `Strg+C` drücken. Das
  Dashboard-Fenster kann man jederzeit separat schließen; der Dienst läuft dann weiter, bis du ihn
  beendest.
- Prüfen, dass der Dienst wirklich beendet ist (WSL-Terminal, nach dem Schließen des Fensters):
  `ss -ltn | grep 4317` zeigt dann nichts. Zeigt es noch eine Zeile, läuft der Dienst weiter;
  dann in WSL `pkill -f dist/server/main.js` ausführen und erneut prüfen.

## Prüfen, dass nur dein PC zugreifen kann

In einem WSL-Terminal, während das Dashboard läuft:

```
ss -ltn | grep 4317
```

Erwartet wird genau eine Zeile mit `127.0.0.1:4317`. Steht dort `0.0.0.0` oder `*`, bitte sofort
melden. Das Dashboard legt keine Firewall-Regel, keine Port-Weiterleitung und keine Änderung an
`.wslconfig` an.

## Typische Fehler

| Meldung                                           | Bedeutung und Lösung                                                                                                                                                                         |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Abhängigkeiten fehlen“                           | Im Repo einmal `pnpm install --frozen-lockfile` ausführen. Der Start installiert nie selbst etwas.                                                                                           |
| „Port 4317 ist von einem anderen Programm belegt“ | Ein anderes Programm nutzt den Port. Es wird nichts geöffnet. Anderes Programm beenden (`ss -ltnp \| grep 4317`) oder `DASHBOARD_PORT` ändern (nur `pnpm dashboard`, nicht die Verknüpfung). |
| „kein CC-Setup-Repo gefunden“                     | Die Datei wurde kopiert statt verknüpft. Verknüpfung neu anlegen (siehe oben).                                                                                                               |
| „Node.js / pnpm wurde in WSL nicht gefunden“      | Node über nvm einrichten und `corepack enable pnpm` in WSL ausführen (`docs/einrichtung.md`).                                                                                                |
| Dashboard zeigt Fehler bei „github“               | In WSL `gh auth status` prüfen und ggf. `gh auth login` ausführen.                                                                                                                           |
| Edge öffnet sich nicht                            | Prüfen, ob Edge installiert ist. Danach `http://127.0.0.1:4317/` manuell in einem Browser öffnen.                                                                                            |
| Ein Fenster erscheint kurz und verschwindet       | Die Verknüpfung nochmals öffnen; Fehlermeldungen bleiben mit „Taste drücken“ stehen.                                                                                                         |

## Technik in Kürze

- Der Dienst (`apps/agent-dashboard`) bindet nur an `127.0.0.1:4317` und liefert die fertig gebaute
  Oberfläche aus (nie `vite dev`/`vite preview`).
- Start-Logik: `scripts/dashboard.mjs`; WSL-Einstieg: `scripts/dashboard-wsl.sh`; Windows-Datei:
  `scripts/agent-dashboard.cmd`.
- Architektur: `docs/adr/0002-agent-dashboard.md`, Bedrohungsmodell:
  `docs/threat-models/agent-dashboard.md`.
