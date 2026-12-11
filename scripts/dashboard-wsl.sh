#!/usr/bin/env bash
# Einstieg für scripts/agent-dashboard.cmd (laeuft in WSL, nicht-interaktive Shell ohne Profil-Dateien).
# Macht node/pnpm auffindbar (nvm bzw. corepack) und ruft scripts/dashboard.mjs auf.
# Aufruf: dashboard-wsl.sh [--probe]
set -u
if [ "$(id -u)" = "0" ]; then
  echo "Der Dienst darf nicht als root laufen. Bitte WSL mit deinem normalen Benutzer starten." >&2
  exit 1
fi
# Port ist fest (wie in agent-dashboard.cmd): so prueft die Probe genau den Port, den Edge oeffnet.
unset DASHBOARD_PORT
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  # nvm ist eine Shell-Funktion und steht nur nach dem Laden von nvm.sh bereit.
  NVM_SH="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  # shellcheck disable=SC1090
  [ -s "$NVM_SH" ] && . "$NVM_SH" >/dev/null 2>&1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js wurde in WSL nicht gefunden. Bitte nvm/Node einrichten (docs/einrichtung.md)." >&2
  exit 1
fi
if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm wurde nicht gefunden. Bitte einmal in WSL ausfuehren: corepack enable pnpm" >&2
  exit 1
fi

cd "$REPO_ROOT" || exit 1

# Begrenzt die Ausgabe des Dienstes (Logdatei der Verknuepfung): nach LOG_LIMIT Bytes wird nur noch
# einmal ein Hinweis ausgegeben, der Rest verworfen. Der Dienst selbst laeuft unveraendert weiter.
cap_output() {
  local limit="${DASHBOARD_LOG_LIMIT:-1048576}" size=0 line noted=0
  while IFS= read -r line || [ -n "$line" ]; do
    size=$((size + ${#line} + 1))
    if [ "$size" -le "$limit" ]; then
      printf '%s\n' "$line"
    elif [ "$noted" = "0" ]; then
      noted=1
      printf '%s\n' "[Log gekuerzt: weitere Ausgaben werden verworfen]"
    fi
  done
}

# Kein exec: Beim Dienst-Start (ohne Argument) wird das Ende fuer die Logdatei markiert, damit
# der versteckte Start (agent-dashboard.cmd --hidden) einen abgestuerzten Dienst sofort erkennt.
if [ "$#" -eq 0 ]; then
  node scripts/dashboard.mjs 2>&1 | cap_output
  rc="${PIPESTATUS[0]}"
  echo "DASHBOARD-SERVICE-ENDED (Exit-Code $rc)"
  exit "$rc"
fi
exec node scripts/dashboard.mjs "$@"
