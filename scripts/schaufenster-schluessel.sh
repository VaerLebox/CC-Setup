#!/usr/bin/env bash
# Legt den Schreibschlüssel (Deploy-Key) für die Veröffentlichung an oder tauscht ihn aus
# (Issue #79, Bedrohungsmodell N-E6). Braucht Admin-Rechte von Marc (Admin-Ablauf, docs/einrichtung.md).
# Aufruf:
#   bash scripts/schaufenster-schluessel.sh setup  <besitzer>/<öffentliches-repo> <besitzer>/<privates-repo> [<quell-repo>]
#   bash scripts/schaufenster-schluessel.sh rotate <besitzer>/<öffentliches-repo> <besitzer>/<privates-repo> [<quell-repo>]
# Beispiel:
#   bash scripts/schaufenster-schluessel.sh setup marc-schlueter-automation/n8n-automation-portfolio marc-schlueter-automation/portfolio-publisher
#
# Was passiert: ed25519-Schlüssel in einem Wegwerf-Ordner erzeugen, als Schreib-Deploy-Key im
# öffentlichen Repo eintragen, den privaten Teil als Secret PORTFOLIO_DEPLOY_KEY im privaten Repo
# ablegen, lokale Kopien löschen (auch bei Fehlern). Außerdem: Actions im öffentlichen Repo aus,
# Rechte im privaten Repo auf das Nötigste, Repository-Variablen SOURCE_REPO und TARGET_REPO setzen.
set -euo pipefail

ACTION="${1:-}"
PUBLIC="${2:-}"
PRIVATE="${3:-}"
SOURCE="${4:-VaerLebox/CC-Setup}"
KEY_TITLE="portfolio-publisher"
SECRET_NAME="PORTFOLIO_DEPLOY_KEY"
REPO_FORMAT='^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'

usage() {
  echo "Aufruf: bash scripts/schaufenster-schluessel.sh <setup|rotate> <besitzer>/<öffentliches-repo> <besitzer>/<privates-repo> [<quell-repo>]" >&2
  exit 1
}
[ "$ACTION" = "setup" ] || [ "$ACTION" = "rotate" ] || usage
for value in "$PUBLIC" "$PRIVATE" "$SOURCE"; do
  [[ "$value" =~ $REPO_FORMAT ]] || usage
done
[ "$PUBLIC" != "$PRIVATE" ] || { echo "Abbruch: Das öffentliche und das private Repo müssen verschieden sein." >&2; exit 1; }

command -v gh >/dev/null || { echo "GitHub CLI (gh) fehlt. Installieren: https://cli.github.com"; exit 1; }
command -v ssh-keygen >/dev/null || { echo "ssh-keygen fehlt (Paket openssh-client)."; exit 1; }
status=$(gh auth status 2>&1) || { echo "Bitte zuerst anmelden: gh auth login (Ablauf: docs/einrichtung.md)"; exit 1; }

# Berechtigungen prüfen, bevor etwas geändert wird (wie in schaufenster-einstellungen.sh).
scope_line=$(grep -i 'token scopes' <<<"$status" | head -n 1 || true)
if [ -z "$scope_line" ]; then
  echo "Abbruch: Die Berechtigungen (Scopes) der GitHub-Anmeldung lassen sich nicht ermitteln." >&2
  echo "Bitte nach docs/einrichtung.md mit 'gh auth login --web' anmelden. Es wurde nichts geändert." >&2
  exit 1
fi
if ! grep -q "'repo'" <<<"$scope_line"; then
  echo "Abbruch: Der aktuellen GitHub-Anmeldung fehlt die Berechtigung: repo." >&2
  echo "Bitte neu anmelden (docs/einrichtung.md, Admin-Ablauf). Es wurde nichts geändert." >&2
  exit 1
fi

# Das Repo mit dem privaten Schlüssel muss wirklich privat sein (P10); im Zweifel Abbruch.
private_flag=$(gh api "repos/$PRIVATE" --jq .private) || private_flag=""
if [ "$private_flag" != "true" ]; then
  echo "Abbruch: $PRIVATE ist nicht als privat bestätigt (Antwort: '${private_flag:-keine}'). Es wurde nichts geändert." >&2
  exit 1
fi

# Vorher prüfen, damit bei einem Fehler nichts halb fertig bleibt.
existing=$(gh api "repos/$PUBLIC/keys" --jq '.[].id')
if [ "$ACTION" = "setup" ] && [ -n "$existing" ]; then
  echo "Abbruch: Im öffentlichen Repo gibt es schon einen Deploy-Key. Zum Austauschen: 'rotate' statt 'setup'." >&2
  exit 1
fi
if [ "$ACTION" = "rotate" ] && [ -z "$existing" ]; then
  echo "Abbruch: Es gibt keinen Deploy-Key zum Austauschen. Zum ersten Anlegen: 'setup' statt 'rotate'." >&2
  exit 1
fi

# Wegwerf-Ordner für den Schlüssel; wird bei jedem Ende (auch Fehler, Strg+C) gelöscht.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "1/6 Actions im öffentlichen Repo abschalten"
gh api -X PUT "repos/$PUBLIC/actions/permissions" -F enabled=false >/dev/null

echo "2/6 Rechte im privaten Repo auf das Nötigste (Token nur lesend, keine PR-Freigabe, nur Actions mit Commit-SHA)"
gh api -X PUT "repos/$PRIVATE/actions/permissions/workflow" \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false >/dev/null
gh api -X PUT "repos/$PRIVATE/actions/permissions" \
  -F enabled=true -f allowed_actions=all -F sha_pinning_required=true >/dev/null

echo "3/6 Repository-Variablen SOURCE_REPO und TARGET_REPO setzen"
gh variable set SOURCE_REPO --repo "$PRIVATE" --body "$SOURCE" >/dev/null
gh variable set TARGET_REPO --repo "$PRIVATE" --body "$PUBLIC" >/dev/null

echo "4/6 Neuen Schlüssel erzeugen (ed25519, nur in einem Wegwerf-Ordner)"
ssh-keygen -q -t ed25519 -N '' -C "$KEY_TITLE" -f "$tmp/key"

echo "5/6 Schlüssel eintragen: öffentlicher Teil als Deploy-Key (Schreibrecht), privater Teil als Secret"
new_id=$(gh api -X POST "repos/$PUBLIC/keys" -f title="$KEY_TITLE" -f key="$(cat "$tmp/key.pub")" -F read_only=false --jq .id)
if ! gh secret set "$SECRET_NAME" --repo "$PRIVATE" <"$tmp/key" >/dev/null; then
  gh api -X DELETE "repos/$PUBLIC/keys/$new_id" >/dev/null || true
  echo "Abbruch: Das Secret konnte nicht gespeichert werden. Der neue Deploy-Key wurde wieder entfernt." >&2
  exit 1
fi
rm -rf "$tmp"

if [ "$ACTION" = "rotate" ]; then
  echo "6/6 Alten Schlüssel entfernen"
else
  echo "6/6 Kontrolle"
fi
for old_id in $existing; do
  gh api -X DELETE "repos/$PUBLIC/keys/$old_id" >/dev/null
done
count=$(gh api "repos/$PUBLIC/keys" --jq 'length')
enabled=$(gh api "repos/$PUBLIC/actions/permissions" --jq .enabled)
if [ "$count" != "1" ] || [ "$enabled" != "false" ]; then
  echo "FEHLER: Erwartet wurde genau 1 Deploy-Key und abgeschaltete Actions, gefunden: Schlüssel=$count, Actions enabled=$enabled." >&2
  exit 1
fi

echo "Fertig. Die lokalen Schlüsseldateien sind gelöscht. Prüfen: gh api repos/$PUBLIC/keys --jq '.[].title'"
