# Legt die Desktop-Verknuepfungen "Claude Agents", "Claude Agents beenden" und "Agenten-Lobby" an.
# Einmal ausfuehren (siehe apps/agent-dashboard/README.md). Mehrfaches Ausfuehren ist unbedenklich:
# nur diese eigenen Verknuepfungen werden ueberschrieben, sonst wird nichts veraendert.
# Der Repo-Pfad wird aus dem Ort dieser Datei abgeleitet; sie muss im WSL-Repo liegen.
# Es werden keine Administrator-Rechte, kein Autostart und keine Systemeinstellungen benoetigt.
param(
    [string]$DesktopDir = [Environment]::GetFolderPath('Desktop'),
    [string]$StateDir = (Join-Path $env:LOCALAPPDATA 'ClaudeAgents')
)
$ErrorActionPreference = 'Stop'

$scriptDir = $PSScriptRoot
if ($scriptDir -notmatch '^\\\\(wsl\$|wsl\.localhost)\\[^\\]+\\') {
    throw "Diese Datei muss im WSL-Repo liegen (\\wsl`$\<Distribution>\... oder \\wsl.localhost\<Distribution>\...), nicht: $scriptDir"
}
$launcher = Join-Path $scriptDir 'agent-dashboard.cmd'
$iconSource = Join-Path $scriptDir 'assets\claude-agents.ico'
$lobbyIconSource = Join-Path $scriptDir '..\apps\agent-lobby\src-tauri\icons\icon.ico'
foreach ($file in @($launcher, $iconSource, $lobbyIconSource)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Datei fehlt: $file" }
}
if (-not (Test-Path -LiteralPath $DesktopDir -PathType Container)) { throw "Desktop-Ordner nicht gefunden: $DesktopDir" }

# Das Icon liegt lokal (nicht im WSL-Netzwerkpfad), damit es auch bei gestopptem WSL angezeigt wird.
New-Item -ItemType Directory -Force -Path $StateDir | Out-Null
$icon = Join-Path $StateDir 'claude-agents.ico'
Copy-Item -LiteralPath $iconSource -Destination $icon -Force
$lobbyIcon = Join-Path $StateDir 'agent-lobby.ico'
Copy-Item -LiteralPath $lobbyIconSource -Destination $lobbyIcon -Force

# Kleine lokale Startdatei mit dem Repo-Pfad (erst hier erzeugt, nie eingecheckt). Sie ruft die Datei im
# Repo auf; so kommt conhost auch mit Pfaden zurecht, die & oder ) enthalten.
$starter = Join-Path $StateDir 'start.cmd'
# % und " wuerden in start.cmd bzw. in der Verknuepfung anders ausgewertet und sind nicht unterstuetzt.
foreach ($value in @($launcher, $starter)) {
    if ($value -match '[%"]') { throw "Der Pfad enthaelt ein Prozentzeichen oder Anfuehrungszeichen und wird nicht unterstuetzt: $value" }
}
Set-Content -LiteralPath $starter -Encoding OEM -Value "@echo off`r`ncall `"$launcher`" %*"

# conhost --headless startet die Batch-Datei ganz ohne Konsolenfenster (auch kein kurzes Aufblitzen).
$system32 = Join-Path $env:SystemRoot 'System32'
$conhost = Join-Path $system32 'conhost.exe'
$cmdExe = Join-Path $system32 'cmd.exe'

function New-DashboardShortcut([string]$Name, [string]$Mode, [string]$Description, [string]$IconFile = $icon) {
    $path = Join-Path $DesktopDir "$Name.lnk"
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = $conhost
    $link.Arguments = "--headless `"$cmdExe`" /d /c `"`"$starter`" $Mode`""
    $link.WorkingDirectory = $env:SystemRoot
    $link.IconLocation = "$IconFile,0"
    $link.Description = $Description
    $link.Save()
    Write-Output "Verknuepfung angelegt: $path"
}

New-DashboardShortcut 'Claude Agents' '--hidden' 'Agenten-Dashboard starten'
New-DashboardShortcut 'Claude Agents beenden' '--hidden --stop' 'Agenten-Dashboard beenden'
New-DashboardShortcut 'Agenten-Lobby' '--hidden --lobby' 'Agenten-Lobby starten' $lobbyIcon
