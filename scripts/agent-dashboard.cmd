@echo off
rem Startet das Agenten-Dashboard (Dienst in WSL) und oeffnet es in einem Edge-App-Fenster.
rem Aufrufe:  (ohne)    sichtbar mit Konsolenfenstern (Notfall-/Entwickler-Weg)
rem           --hidden  ohne Konsolenfenster, Meldungen als Dialog + Logdatei (Desktop-Verknuepfung)
rem           --stop    beendet den Dienst (nur zusammen mit --hidden als Desktop-Verknuepfung)
rem           --lobby   startet statt Edge die Agenten-Lobby (Installation: pnpm lobby:install in WSL)
rem Die Verknuepfungen legt scripts/install-dashboard-shortcuts.ps1 an, siehe apps/agent-dashboard/README.md.
rem Der Repo-Pfad und die WSL-Distribution werden aus dem Ort dieser Datei abgeleitet (%~dp0).
rem Der Port muss zu DEFAULT_PORT in apps/agent-dashboard/src/server/config.ts passen.
rem Pfade immer als "%~dp0." quoten: ein Backslash direkt vor dem Anfuehrungszeichen wuerde es maskieren.
setlocal
rem Kein UNC-Arbeitsverzeichnis (cmd.exe unterstuetzt es nicht).
pushd "%SystemRoot%"
set "PORT=4317"
set "WSL=%SystemRoot%\System32\wsl.exe"
set "TIMEOUT=%SystemRoot%\System32\timeout.exe"
set "POWERSHELL=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

set "HIDDEN="
set "STOP="
set "LOBBY="
for %%A in (%*) do (
  if /i "%%~A"=="--hidden" set "HIDDEN=1"
  if /i "%%~A"=="--stop" set "STOP=1"
  if /i "%%~A"=="--lobby" set "LOBBY=1"
)
set "LOGDIR=%LOCALAPPDATA%\ClaudeAgents"
set "LOG=%LOGDIR%\dashboard.log"
set "LOCK=%LOGDIR%\start.lock"
set "CCFILTER="
rem Fester Pfad, nie ueber PATH gesucht (Bedrohungsmodell E-6).
set "LOBBYEXE=%LOCALAPPDATA%\ClaudeAgents\lobby\agent-lobby.exe"
if defined HIDDEN if not exist "%LOGDIR%" mkdir "%LOGDIR%"
if defined LOBBY if not defined STOP if not exist "%LOBBYEXE%" goto nolobby

rem (Doppelte Anfuehrungszeichen um den ganzen Befehl in for /f: sonst entfernt cmd die inneren.)
rem Distribution aus \\wsl$\<distro>\... oder \\wsl.localhost\<distro>\... lesen.
set "HOST="
set "DISTRO="
for /f "tokens=1,2 delims=\" %%A in ("%~dp0.") do (
  set "HOST=%%A"
  set "DISTRO=%%B"
)
set "OK="
if /i "%HOST%"=="wsl$" set "OK=1"
if /i "%HOST%"=="wsl.localhost" set "OK=1"
if not defined OK goto nowsl
if not defined DISTRO goto nowsl
rem wsl.exe verarbeitet -d "name" in Anfuehrungszeichen nicht; deshalb ohne, aber nur mit sicheren Zeichen.
rem Ein Semikolon (Kommentarzeichen von for /f) wuerde die Pruefung unten umgehen und ist nie Teil eines Namens.
if not "%DISTRO:;=%"=="%DISTRO%" goto nowsl
rem Pruefung ohne Shell-Auswertung: Die erlaubten Zeichen sind Trenner; bleibt ein Rest uebrig, ist der Name unsicher.
rem Das vorangestellte x verhindert, dass ein Name mit ; (Kommentarzeichen) uebersprungen wird.
for /f "delims=xabcdefghijklmnopqrstuvwyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-" %%X in ("x%DISTRO%") do goto nowsl

rem Windows-Netzwerkpfad dieser Datei in einen WSL-Pfad umwandeln.
set "WSLDIR="
for /f "usebackq delims=" %%P in (`^""%WSL%" -d %DISTRO% -e wslpath -u "%~dp0."^"`) do set "WSLDIR=%%P"
if not defined WSLDIR goto nowsl

if /i "%~1"=="--service" goto service
if defined STOP goto stop
if defined HIDDEN goto hidden

rem Gehoert diese Datei zu einem CC-Setup-Repo? (Pruefung und Fehlermeldung macht dashboard.mjs.)
"%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --probe
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" goto open
if "%RC%"=="2" goto start
goto failed

:start
echo Dashboard wird gestartet (beim ersten Mal dauert der Build etwas) ...
start "Agent-Dashboard - dieses Fenster schliessen zum Beenden" "%~f0" --service
for /l %%I in (1,1,60) do (
  "%TIMEOUT%" /t 2 /nobreak >nul
  "%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --probe >nul 2>&1 && goto open
)
echo Das Dashboard ist nach 2 Minuten nicht bereit. Siehe Meldungen im Dienst-Fenster.
goto failed

:service
rem Dienst-Fenster: bleibt bei einem Fehler offen, damit die Meldung lesbar ist.
"%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh"
if errorlevel 1 (
  echo.
  echo Der Dienst wurde mit einem Fehler beendet. Meldung siehe oben.
  pause
)
exit /b %ERRORLEVEL%

:hidden
rem Ohne Konsolenfenster: Ausgaben in die Logdatei, Fehler als Dialog. Zum Warten dient ping (die Warte-Hilfe von Windows braucht eine Konsole).
rem Die Logdatei gehoert dem laufenden Dienst; die Pruefung schreibt deshalb zuerst in eine eigene Datei.
"%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --probe > "%LOGDIR%\probe.log" 2>&1
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" goto open
if "%RC%"=="2" goto hstart
copy /y "%LOGDIR%\probe.log" "%LOG%" >nul
goto hfailed

:hstart
rem Sperre gegen einen zweiten Dienst bei erneutem Doppelklick waehrend des Starts (mkdir ist atomar).
rem Wer die Sperre nicht bekommt, wartet nur auf den laufenden Start und fasst die Logdatei nicht an.
mkdir "%LOCK%" 2>nul || goto hwait
type nul > "%LOG%"
rem Der Dienst laeuft ohne Fenster weiter; seine Ausgabe landet in der Logdatei. Endet er, steht dort DASHBOARD-SERVICE-ENDED.
rem (start mit der .cmd selbst scheitert bei Pfaden mit & oder ); deshalb wird wsl.exe direkt gestartet.)
start "" /b "%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" >> "%LOG%" 2>&1
for /l %%I in (1,1,60) do (
  "%SystemRoot%\System32\findstr.exe" /c:"DASHBOARD-SERVICE-ENDED" "%LOG%" >nul 2>&1 && goto hfailed
  "%SystemRoot%\System32\ping.exe" -n 2 127.0.0.1 >nul
  "%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --probe >nul 2>&1 && goto hready
)
echo Das Dashboard ist nach 2 Minuten nicht bereit. >> "%LOG%"
goto hfailed

:hwait
rem Ein anderer Start laeuft. Nach 2 Minuten gilt die Sperre als verwaist: entfernen und selbst starten.
for /l %%I in (1,1,60) do (
  "%SystemRoot%\System32\ping.exe" -n 2 127.0.0.1 >nul
  "%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --probe >nul 2>&1 && goto open
)
rmdir "%LOCK%" 2>nul
goto hstart

:hready
rem Der Dienst ist bereit. Steht die Branch-Warnung im Log, zuerst anzeigen (Edge oeffnet danach trotzdem).
"%SystemRoot%\System32\findstr.exe" /c:"WARNUNG:" "%LOG%" >nul 2>&1 || goto open
set "CCTITLE=Claude Agents"
set "CCHEAD=Hinweis zum Start:"
set "CCFILTER=WARNUNG:"
call :showdialog
goto open

:hfailed
rmdir "%LOCK%" 2>nul
set "CCTITLE=Claude Agents"
set "CCHEAD=Das Dashboard konnte nicht gestartet werden."
goto dialog

:stop
set "LOG=%LOGDIR%\stop.log"
"%WSL%" -d %DISTRO% -e bash "%WSLDIR%/dashboard-wsl.sh" --stop > "%LOG%" 2>&1
set "RC=%ERRORLEVEL%"
set "CCTITLE=Claude Agents beenden"
set "CCHEAD=Das Beenden hat nicht geklappt."
if "%RC%"=="0" set "CCHEAD=Claude Agents wurde beendet."
if "%RC%"=="2" set "CCHEAD=Claude Agents lief gar nicht."
goto dialog

:dialog
call :showdialog
exit /b 1

:showdialog
rem Zeigt Titel, Kopfzeile, die letzten Zeilen der Logdatei (mit CCFILTER nur die passenden Zeilen) und deren Ort.
rem Texte laufen ueber Umgebungsvariablen.
"%POWERSHELL%" -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; $l = @(Get-Content -Encoding UTF8 -LiteralPath $env:LOG -ErrorAction SilentlyContinue); if ($env:CCFILTER) { $l = @($l | Where-Object { $_ -like ('*' + $env:CCFILTER + '*') }) }; $t = ($l | Select-Object -Last 8) -join [Environment]::NewLine; [void][System.Windows.Forms.MessageBox]::Show($env:CCHEAD + [Environment]::NewLine + [Environment]::NewLine + $t + [Environment]::NewLine + [Environment]::NewLine + 'Logdatei: ' + $env:LOG, $env:CCTITLE)"
exit /b 0

:open
rmdir "%LOCK%" 2>nul
if defined LOBBY goto openlobby
start "" msedge --app=http://127.0.0.1:%PORT%/
exit /b 0

:openlobby
rem Der Dienst hat ueber --probe eine gueltige Antwort mit passender Version geliefert (Bedrohungsmodell S-3).
rem Laeuft die Lobby schon, wird keine zweite gestartet.
"%SystemRoot%\System32\tasklist.exe" /nh /fi "imagename eq agent-lobby.exe" | "%SystemRoot%\System32\find.exe" /i "agent-lobby.exe" >nul && exit /b 0
start "" "%LOBBYEXE%"
exit /b 0

:nolobby
set "MSG=Die Agenten-Lobby ist nicht installiert. Bitte in WSL im Repo pnpm lobby:install ausfuehren."
if defined HIDDEN (
  echo %MSG% > "%LOG%"
  set "CCTITLE=Claude Agents"
  set "CCHEAD=Die Agenten-Lobby konnte nicht gestartet werden."
  goto dialog
)
echo %MSG%
goto failed

:nowsl
set "MSG=Der Pfad dieser Datei liegt nicht in WSL. Erwartet wird \\wsl$\^<Distribution^>\... oder \\wsl.localhost\^<Distribution^>\..."
if defined HIDDEN (
  echo %MSG% > "%LOG%"
  echo Die Verknuepfungen bitte neu anlegen (install-dashboard-shortcuts.ps1^). >> "%LOG%"
  set "CCTITLE=Claude Agents"
  set "CCHEAD=Das Dashboard konnte nicht gestartet werden."
  goto dialog
)
echo %MSG%
echo Diese Datei muss im WSL-Repo liegen; auf dem Desktop nur eine Verknuepfung anlegen.

:failed
echo.
pause
exit /b 1
