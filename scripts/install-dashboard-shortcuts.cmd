@echo off
rem Doppelklick-Einstieg: legt die Desktop-Verknuepfungen an (ruft install-dashboard-shortcuts.ps1 auf).
rem Die Datei muss im WSL-Repo liegen (\\wsl$\... oder \\wsl.localhost\...). Keine Admin-Rechte noetig.
setlocal
pushd "%SystemRoot%"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-dashboard-shortcuts.ps1"
echo.
pause
