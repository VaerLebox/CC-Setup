#!/usr/bin/env bash
# Einstieg für scripts/agent-dashboard.cmd (laeuft in WSL, nicht-interaktive Shell ohne Profil-Dateien).
# Macht node/pnpm auffindbar (nvm bzw. corepack) und ruft scripts/dashboard.mjs auf.
# Aufruf: dashboard-wsl.sh [--probe]
set -u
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
  command -v corepack >/dev/null 2>&1 && corepack enable pnpm >/dev/null 2>&1
fi
if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm wurde nicht gefunden. Bitte in WSL ausfuehren: corepack enable pnpm" >&2
  exit 1
fi

cd "$REPO_ROOT" || exit 1
exec node scripts/dashboard.mjs "$@"
