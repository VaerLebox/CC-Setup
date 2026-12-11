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

## Einrichtung (einmal) und Start wie eine App

Einmal einrichten, ein Schritt:

1. Öffne im Windows-Explorer das Repo in WSL, z. B. über die Adresszeile
   `\\wsl$\Ubuntu\` oder `\\wsl.localhost\Ubuntu\` („Ubuntu“ ist der Name deiner
   WSL-Distribution) und gehe in den Ordner `CC-Setup\scripts`.
2. Doppelklick auf `install-dashboard-shortcuts.cmd`. Es erscheint kurz ein Fenster mit
   „Verknüpfung angelegt“ (zweimal); Taste drücken zum Schließen. Eine Zeile „UNC-Pfade werden
   nicht unterstützt“ davor ist nur eine Warnung von Windows und harmlos. Die Datei startet
   PowerShell mit `-ExecutionPolicy Bypass`, damit das mitgelieferte Skript trotz Windows-
   Standardeinstellung läuft; das gilt nur für diesen einen Aufruf, nichts wird dauerhaft geändert.

Danach liegen zwei Symbole mit eigenem Icon (drei Ampel-Punkte) auf deinem Desktop:

- **Claude Agents**: Doppelklick startet das Dashboard und öffnet es in einem eigenen Fenster
  (Edge im App-Modus). Es erscheint **kein** Konsolenfenster. Beim ersten Mal dauert der Aufbau
  eine halbe Minute. Läuft das Dashboard schon, wird nur das Fenster geöffnet, nie ein zweiter Dienst.
- **Claude Agents beenden**: Doppelklick beendet den Dienst. Ein kleines Fenster bestätigt das.

Das Einrichtungs-Skript kann man gefahrlos erneut ausführen (z. B. nach dem Verschieben des Repos);
es überschreibt nur diese beiden Verknüpfungen. Es braucht keine Administrator-Rechte, startet
nichts beim Windows-Start und ändert keine Systemeinstellungen. Es legt zusätzlich im Ordner
`%LOCALAPPDATA%\ClaudeAgents` eine Kopie des Icons, eine kleine `start.cmd` (mit dem Pfad zu deinem
Repo) und die Logdateien ab. Das Icon ist selbst erstellt und steht wie das Repo unter der
Repo-Lizenz.

### Wenn etwas nicht klappt

Fehler bleiben sichtbar: Es öffnet sich ein Meldungsfenster mit den letzten Zeilen der Logdatei
und dem Ort der Logdatei: `%LOCALAPPDATA%\ClaudeAgents\dashboard.log` (Eingabe in die
Explorer-Adresszeile öffnet den Ordner). Typische Fälle stehen unten in der Tabelle.

### Wichtig: Es läuft der Code deines Repo-Ordners (vorher `git pull`)

Das Dashboard führt immer den Code aus, der im Repo-Ordner auf deinem PC liegt, nicht den von
GitHub. Neue Funktionen und Fehlerbehebungen, die im Team fertig und freigegeben sind, landen
dort erst, wenn du den Ordner aktualisierst. Dafür in einem WSL-Terminal im Repo ausführen:

```
git switch main
git pull
```

Steht im Repo ein anderer Branch als `main`, läuft dessen Code (steht dann als Warnung am Anfang
der Logdatei). Nach dem Aktualisieren das Dashboard einmal beenden und neu starten.

### Der Dienst läuft im Hintergrund: so beendest du ihn

Der Dienst hat kein Fenster und läuft, bis du ihn beendest. Das passiert nicht von selbst, wenn du
das Dashboard-Fenster schließt. Beenden geht so:

- Doppelklick auf **Claude Agents beenden** (ohne Terminal).
- Ein Neustart von Windows oder `wsl --shutdown` beendet ihn ebenfalls. Es gibt keinen Autostart.
- Nachweis (WSL-Terminal): `ss -ltn | grep 4317` zeigt danach nichts mehr.

Wer das Beenden vergisst, merkt es daran, dass beim nächsten Doppelklick auf **Claude Agents**
sofort das Fenster aufgeht, ohne dass etwas aufgebaut wird. Der Dienst ist nur von deinem PC aus
erreichbar (nur `127.0.0.1`) und liest nur.

## Start über die Datei (Notfall-Weg mit sichtbaren Fenstern)

Wenn die Verknüpfungen Probleme machen, kannst du `scripts\agent-dashboard.cmd` als Verknüpfung
(nicht als Kopie!) auf den Desktop legen: Rechtsklick auf die Datei, „Senden an“, „Desktop
(Verknüpfung erstellen)“. Dann öffnet sich ein Fenster „Agent-Dashboard …“ (der Dienst), das bei
einem Fehler offen bleibt. Dieses Fenster zu schließen (oder `Strg+C`) beendet den Dienst. Der Port
ist fest 4317; `DASHBOARD_PORT` wird vom Start per Verknüpfung bewusst ignoriert.

Der Dienst läuft nie als root und installiert nie etwas selbst. Fehlt pnpm, steht der Befehl
(`corepack enable pnpm`) in der Meldung; den führst du einmal selbst in WSL aus. Meldet Windows
„UNC-Pfade werden nicht unterstützt“, ist das nur eine Warnung.

## Start per Befehl (Alternative)

In einem WSL-Terminal im Repo:

```
pnpm dashboard
```

Danach im Browser `http://127.0.0.1:4317/` öffnen (immer genau diese Zahlenadresse verwenden).

## Was die Ampeln bedeuten

Die Ampel zeigt den Prüfstatus (Tests und Prüfungen) eines Pull Requests:

- **Grün**: alle Prüfungen bestanden.
- **Rot**: mindestens eine Prüfung ist fehlgeschlagen.
- **Gelb**: Prüfungen laufen noch.
- **Grau**: keine Prüfungen vorhanden (bei Issues immer grau).

Die Daten werden etwa alle 30 Sekunden aktualisiert; GitHub wird höchstens einmal pro Minute
gefragt. Meldet das Dashboard einen Fehler bei einer Datenquelle, bleiben die übrigen Daten sichtbar.

## Prüfen, dass nur dein PC zugreifen kann

In einem WSL-Terminal, während das Dashboard läuft:

```
ss -ltn | grep 4317
```

Erwartet wird genau eine Zeile mit `127.0.0.1:4317`. Steht dort `0.0.0.0` oder `*`, bitte sofort
melden. Das Dashboard legt keine Firewall-Regel, keine Port-Weiterleitung und keine Änderung an
`.wslconfig` an.

## Typische Fehler

| Meldung                                            | Bedeutung und Lösung                                                                                                                                                                         |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Abhängigkeiten fehlen“                            | Im Repo einmal `pnpm install --frozen-lockfile` ausführen. Der Start installiert nie selbst etwas.                                                                                           |
| „Port 4317 ist von einem anderen Programm belegt“  | Ein anderes Programm nutzt den Port. Es wird nichts geöffnet. Anderes Programm beenden (`ss -ltnp \| grep 4317`) oder `DASHBOARD_PORT` ändern (nur `pnpm dashboard`, nicht die Verknüpfung). |
| „Der Build ist fehlgeschlagen“                     | Die Logdatei zeigt den Fehler. Meist hilft `git pull` und danach `pnpm install --frozen-lockfile` im Repo.                                                                                   |
| „nach 2 Minuten nicht bereit“                      | Der Start hat zu lange gedauert. Logdatei ansehen, dann noch einmal auf **Claude Agents** doppelklicken.                                                                                     |
| Verknüpfung tut nichts / „Pfad liegt nicht in WSL“ | Das Repo wurde verschoben. `install-dashboard-shortcuts.cmd` aus dem neuen Ort erneut ausführen.                                                                                             |
| „kein CC-Setup-Repo gefunden“                      | Die Datei wurde kopiert statt verknüpft. Verknüpfung neu anlegen (siehe oben).                                                                                                               |
| „Node.js / pnpm wurde in WSL nicht gefunden“       | Node über nvm einrichten und `corepack enable pnpm` in WSL ausführen (`docs/einrichtung.md`).                                                                                                |
| Dashboard zeigt Fehler bei „github“                | In WSL `gh auth status` prüfen und ggf. `gh auth login` ausführen.                                                                                                                           |
| Edge öffnet sich nicht                             | Prüfen, ob Edge installiert ist. Danach `http://127.0.0.1:4317/` manuell in einem Browser öffnen.                                                                                            |

## Technik in Kürze

- Der Dienst (`apps/agent-dashboard`) bindet nur an `127.0.0.1:4317` und liefert die fertig gebaute
  Oberfläche aus (nie `vite dev`/`vite preview`).
- Start-Logik: `scripts/dashboard.mjs`; WSL-Einstieg: `scripts/dashboard-wsl.sh`; Windows-Datei:
  `scripts/agent-dashboard.cmd` (Modi `--hidden` und `--stop`); Verknüpfungen:
  `scripts/install-dashboard-shortcuts.ps1` (Icon: `scripts/assets/claude-agents.ico`).
- Architektur: `docs/adr/0002-agent-dashboard.md`, Bedrohungsmodell:
  `docs/threat-models/agent-dashboard.md`.
