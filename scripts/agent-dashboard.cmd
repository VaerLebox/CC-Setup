@echo off
rem Startet das Agenten-Dashboard (Dienst in WSL) und oeffnet es in einem Edge-App-Fenster.
rem Als VERKNUEPFUNG auf den Desktop legen (nicht kopieren), siehe apps/agent-dashboard/README.md.
rem Der Repo-Pfad und die WSL-Distribution werden aus dem Ort dieser Datei abgeleitet (%~dp0).
rem Der Port muss zu DEFAULT_PORT in apps/agent-dashboard/src/server/config.ts passen.
rem Pfade immer als "%~dp0." quoten: ein Backslash direkt vor dem Anfuehrungszeichen wuerde es maskieren.
setlocal
rem Kein UNC-Arbeitsverzeichnis (cmd.exe unterstuetzt es nicht).
pushd "%SystemRoot%"
set "PORT=4317"
set "WSL=%SystemRoot%\System32\wsl.exe"
set "TIMEOUT=%SystemRoot%\System32\timeout.exe"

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
set DISTRO | "%SystemRoot%\System32\findstr.exe" /r /x "DISTRO=[A-Za-z0-9._-]*" >nul || goto nowsl

rem Windows-Netzwerkpfad dieser Datei in einen WSL-Pfad umwandeln.
set "WSLDIR="
for /f "usebackq delims=" %%P in (`""%WSL%" -d %DISTRO% -e wslpath -u "%~dp0.""`) do set "WSLDIR=%%P"
if not defined WSLDIR goto nowsl

if /i "%~1"=="--service" goto service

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

:open
start "" msedge --app=http://127.0.0.1:%PORT%/
exit /b 0

:nowsl
echo Der Pfad dieser Datei liegt nicht in WSL (erwartet: \\wsl$\^<Distribution^>\... oder \\wsl.localhost\^<Distribution^>\...).
echo Diese Datei muss im WSL-Repo liegen; auf dem Desktop nur eine Verknuepfung anlegen.

:failed
echo.
pause
exit /b 1
