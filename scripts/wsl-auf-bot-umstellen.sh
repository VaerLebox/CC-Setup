#!/usr/bin/env bash
# Stellt WSL auf das Bot-Konto um (Teil A, Schritte 13 und 14 aus Issue #27, ADR 0003).
# Aufruf im Ubuntu-Terminal:  bash scripts/wsl-auf-bot-umstellen.sh <bot-name> <bot-noreply-adresse>
# Der Bot-Token wird verdeckt abgefragt: nie sichtbar, nie in der Shell-Historie, nie in einer Datei.
set -euo pipefail
# Kein "set -x": der Token darf in keinem Protokoll auftauchen.

BOT_NAME="${1:-}"
BOT_EMAIL="${2:-}"

fail() {
  echo "FEHLER: $*" >&2
  exit 1
}

[[ "$BOT_NAME" =~ ^[A-Za-z0-9-]+$ ]] ||
  fail "Aufruf: bash scripts/wsl-auf-bot-umstellen.sh <bot-name> <bot-name>@users.noreply.github.com"
[[ "$BOT_EMAIL" =~ ^[0-9A-Za-z+._-]+@users\.noreply\.github\.com$ ]] ||
  fail "Die E-Mail muss die noreply-Adresse des Bots sein (…@users.noreply.github.com)."

command -v gh >/dev/null || fail "GitHub CLI (gh) fehlt."
command -v git >/dev/null || fail "git fehlt."
[ -z "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ] ||
  fail "GH_TOKEN oder GITHUB_TOKEN ist gesetzt. Bitte 'unset GH_TOKEN GITHUB_TOKEN' und neu starten. Es wurde nichts geändert."

# Gibt zeilenweise "Herkunft<TAB>Schlüssel<TAB>Wert" für alle credential-Helper aus.
list_helpers() {
  local line origin rest key value
  git config --show-origin --get-regexp 'credential.*helper' 2>/dev/null |
    while IFS= read -r line; do
      origin="${line%%$'\t'*}"
      rest="${line#*$'\t'}"
      key="${rest%% *}"
      value="${rest#"$key"}"
      value="${value# }"
      printf '%s\t%s\t%s\n' "$origin" "$key" "$value"
    done
}

is_windows_helper() {
  [[ "$1" =~ manager ]] || [[ "$1" == */mnt/c/* ]]
}

count_gh_accounts() {
  local out
  out=$(gh auth status 2>&1 || true)
  grep -c 'Logged in to' <<<"$out" || true
}

# Alle Prüfungen vor der ersten Änderung: bei einem Fehler bleibt alles, wie es war.
precheck_helpers() {
  local origin key value
  while IFS=$'\t' read -r origin key value; do
    [ -n "$value" ] || continue # leere Zeile setzt die Helper-Liste zurück, das ist harmlos
    if is_windows_helper "$value"; then
      if [[ "$origin" == file:/etc/* ]]; then
        echo "Der Windows-Helper steht in $origin (System-Konfiguration)." >&2
        fail "Bitte selbst entfernen: sudo git config --system --unset-all $key – danach das Skript neu starten. Es wurde nichts geändert."
      fi
      git config --global --get-all "$key" >/dev/null 2>&1 ||
        fail "Der Windows-Helper steht in $origin, nicht in deiner globalen Git-Konfiguration. Bitte dem Moderator melden. Es wurde nichts geändert."
    elif [[ "$value" != *"gh auth git-credential"* ]]; then
      echo "Unbekannter credential-Helper '$value' ($key, Herkunft: $origin)." >&2
      if [[ "$value" == store* ]]; then
        echo "'store' legt Zugangsdaten im Klartext ab. Bitte ~/.git-credentials prüfen und die Datei löschen, wenn dort ein GitHub-Eintrag steht." >&2
      fi
      fail "Das Skript kennt nur Windows-Helper und 'gh auth git-credential'. Bitte dem Moderator melden. Es wurde nichts geändert."
    fi
  done < <(list_helpers)
}

# Entfernt jeden Windows-Helper-Schlüssel genau einmal aus der globalen Konfiguration.
remove_windows_helpers() {
  local origin key value handled=" "
  while IFS=$'\t' read -r origin key value; do
    is_windows_helper "$value" || continue
    [[ "$handled" != *" $key "* ]] || continue
    handled="$handled$key "
    echo "Entferne Windows-Helper ($key) aus der eigenen Git-Konfiguration."
    if git config --global --get-all "$key" >/dev/null 2>&1; then
      git config --global --unset-all "$key" ||
        fail "Konnte $key nicht entfernen (Herkunft: $origin)."
    fi
  done < <(list_helpers)
}

# Prüft: alle Helper sind nur 'gh auth git-credential' (und mindestens einer ist da).
helpers_only_gh() {
  local origin key value found=0
  while IFS=$'\t' read -r origin key value; do
    [ -n "$value" ] || continue
    [[ "$value" == *"gh auth git-credential"* ]] || return 1
    found=1
  done < <(list_helpers)
  [ "$found" -eq 1 ]
}

precheck_helpers
[ "$(count_gh_accounts)" -le 1 ] ||
  fail "In gh sind mehrere Konten angemeldet. Bitte dem Moderator melden. Es wurde nichts geändert."

echo "Dieses Skript meldet dein eigenes GitHub-Konto in WSL ab und meldet den Bot '$BOT_NAME' an."
read -r -p "Fortfahren? (j/N) " answer || answer=""
[[ "$answer" =~ ^[jJ]$ ]] || fail "Abgebrochen. Es wurde nichts geändert."

# Token zuerst lesen und prüfen, damit ein Fehler dich nicht abgemeldet zurücklässt.
echo "Bot-Token einfügen (wird nicht angezeigt) und Enter drücken:"
IFS= read -rs token || token=""
echo
[ -n "$token" ] || fail "Kein Token eingegeben. Es wurde nichts geändert."
[[ ! "$token" =~ [[:space:]] ]] || fail "Der Token enthält Leerzeichen. Es wurde nichts geändert."

login=$(GH_TOKEN="$token" gh api user --jq .login 2>/dev/null) ||
  { token=""; fail "GitHub hat den Token abgelehnt. Es wurde nichts geändert."; }
if [ "$login" != "$BOT_NAME" ]; then
  token=""
  fail "Der Token gehört zu '$login', erwartet war '$BOT_NAME'. Es wurde nichts geändert."
fi

remove_windows_helpers
while IFS=$'\t' read -r _ _ value; do
  ! is_windows_helper "$value" || fail "Es ist noch ein Windows-Helper eingetragen. Bitte dem Moderator melden."
done < <(list_helpers)

if [ "$(count_gh_accounts)" -ge 1 ]; then
  echo "Melde dein eigenes Konto in der GitHub CLI ab."
  logout_err=$(gh auth logout --hostname github.com 2>&1 >/dev/null) ||
    { token=""; fail "Abmelden in gh ist fehlgeschlagen: $logout_err. Starte das Skript danach noch einmal; klappt es wieder nicht, sag es dem Moderator."; }
else
  echo "In gh war kein Konto angemeldet, es gibt nichts abzumelden."
fi

echo "Melde den Bot an."
printf '%s\n' "$token" | gh auth login --hostname github.com --with-token ||
  { token=""; fail "Anmeldung des Bots fehlgeschlagen. Du bist in WSL jetzt bei GitHub abgemeldet. Starte das Skript noch einmal; klappt es wieder nicht, sag es dem Moderator."; }
token=""

gh auth setup-git || fail "gh auth setup-git ist fehlgeschlagen."
git config --global user.name "$BOT_NAME" || fail "Konnte git user.name nicht setzen."
git config --global user.email "$BOT_EMAIL" || fail "Konnte git user.email nicht setzen."

# Kontrolle.
actual=$(gh api user --jq .login 2>/dev/null) || fail "Kontrolle fehlgeschlagen: gh erreicht GitHub nicht."
[ "$actual" = "$BOT_NAME" ] || fail "Kontrolle fehlgeschlagen: angemeldet ist '$actual', nicht '$BOT_NAME'."

accounts=$(count_gh_accounts)
[ "$accounts" -eq 1 ] || fail "Kontrolle fehlgeschlagen: in gh sind $accounts Konten angemeldet, erwartet 1."

helpers_only_gh || fail "Kontrolle fehlgeschlagen: git hat noch andere credential-Helper als 'gh auth git-credential'."

[ "$(git config --global user.name)" = "$BOT_NAME" ] &&
  [ "$(git config --global user.email)" = "$BOT_EMAIL" ] ||
  fail "Kontrolle fehlgeschlagen: Git-Name oder E-Mail stimmen nicht."

echo "OK: nur Bot angemeldet, Helper nur gh"
echo "Noch von Hand (Schritt 15 in #27): Windows-Anmeldeinformationen löschen und OAuth-Apps im Browser widerrufen."
