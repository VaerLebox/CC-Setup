@echo off
rem Startet das Agenten-Dashboard (Dienst in WSL) und oeffnet es in einem Edge-App-Fenster.
rem Als VERKNUEPFUNG auf den Desktop legen (nicht kopieren), siehe apps/agent-dashboard/README.md.
rem Der Repo-Pfad wird aus dem Ort dieser Datei abgeleitet (%~dp0), nichts ist fest eingetragen.
rem Der Port muss zu DEFAULT_PORT in apps/agent-dashboard/src/server/config.ts passen.
setlocal
set "PORT=4317"

rem Windows-Netzwerkpfad (\\wsl...) dieser Datei in einen WSL-Pfad umwandeln.
set "WSLDIR="
for /f "usebackq delims=" %%P in (`wsl.exe -e wslpath -u "%~dp0"`) do set "WSLDIR=%%P"
if not defined WSLDIR goto nowsl

rem Gehoert diese Datei zu einem CC-Setup-Repo? (Pruefung und Fehlermeldung macht dashboard.mjs.)
wsl.exe -e bash "%WSLDIR%/dashboard-wsl.sh" --probe
set "RC=%ERRORLEVEL%"
if "%RC%"=="0" goto open
if "%RC%"=="2" goto start
goto failed

:start
echo Dashboard wird gestartet (beim ersten Mal dauert der Build etwas) ...
start "Agent-Dashboard - dieses Fenster schliessen zum Beenden" wsl.exe -e bash "%WSLDIR%/dashboard-wsl.sh"
for /l %%I in (1,1,60) do (
  timeout /t 2 /nobreak >nul
  wsl.exe -e bash "%WSLDIR%/dashboard-wsl.sh" --probe >nul 2>&1 && goto open
)
echo Das Dashboard ist nach 2 Minuten nicht bereit. Siehe Meldungen im Dienst-Fenster.
goto failed

:open
start "" msedge --app=http://127.0.0.1:%PORT%/
exit /b 0

:nowsl
echo WSL wurde nicht gefunden oder der Pfad dieser Datei liegt nicht in WSL.
echo Diese Datei muss im WSL-Repo liegen; auf dem Desktop nur eine Verknuepfung anlegen.

:failed
echo.
pause
exit /b 1
