#!/usr/bin/env bash
# Legt den n8n-API-Schlüssel (nur lesen) in WSL ab (Teil B, Schritt 10 aus Issue #27).
# Aufruf im Ubuntu-Terminal:  bash scripts/n8n-schluessel-ablegen.sh
# Der Schlüssel wird verdeckt abgefragt und landet nur in ~/.config/cc-setup/n8n.env (nie im Repo).
set -euo pipefail
# Kein "set -x": der Schlüssel darf in keinem Protokoll auftauchen.

CONFIG_DIR="$HOME/.config/cc-setup"
ENV_FILE="$CONFIG_DIR/n8n.env"

fail() {
  echo "FEHLER: $*" >&2
  exit 1
}

umask 077
mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"

if [ -e "$ENV_FILE" ]; then
  read -r -p "$ENV_FILE existiert schon. Überschreiben? (j/N) " answer || answer=""
  [[ "$answer" =~ ^[jJ]$ ]] || fail "Abgebrochen. Die vorhandene Datei bleibt unverändert."
fi

echo "n8n-API-Schlüssel einfügen (wird nicht angezeigt) und Enter drücken:"
IFS= read -rs key || key=""
echo
[ -n "$key" ] || fail "Kein Schlüssel eingegeben. Es wurde nichts geändert."
[[ ! "$key" =~ [[:space:]] ]] || fail "Der Schlüssel enthält Leerzeichen. Es wurde nichts geändert."

# Erst in eine Temp-Datei im selben Ordner schreiben, dann umbenennen: nie eine halbe Datei.
tmp=$(mktemp "$CONFIG_DIR/n8n.env.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf 'N8N_URL=http://127.0.0.1:5678\nN8N_API_KEY=%s\n' "$key" >"$tmp"
key=""
chmod 600 "$tmp"
mv -f "$tmp" "$ENV_FILE"

echo "OK: $ENV_FILE geschrieben (Rechte 600, Ordner 700)"
