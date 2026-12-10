#!/usr/bin/env bash
# Richtet das öffentliche Schaufenster-Repo auf GitHub ein (einmalig, braucht Admin-Rechte von Marc).
# Danach den Schlüssel anlegen: scripts/schaufenster-schluessel.sh (privates Repo portfolio-publisher).
# Aufruf (Admin-Ablauf aus ADR 0003, Abschnitt 4a):
#   bash scripts/schaufenster-einstellungen.sh marc-schlueter-automation/n8n-automation-portfolio
set -euo pipefail

REPO="${1:-}"
[ -n "$REPO" ] || { echo "Aufruf: bash scripts/schaufenster-einstellungen.sh <besitzer>/<repo>" >&2; exit 1; }
RULESET_DIR="$(dirname "$0")/../.github/rulesets/showcase"

command -v gh >/dev/null || { echo "GitHub CLI (gh) fehlt. Installieren: https://cli.github.com"; exit 1; }
status=$(gh auth status 2>&1) || { echo "Bitte zuerst anmelden: gh auth login (Ablauf: docs/einrichtung.md)"; exit 1; }

# Die Berechtigungen der aktuellen Anmeldung prüfen, bevor etwas geändert wird (G-I2).
# Die Web-Anmeldung der CLI fordert immer mindestens repo, read:org und gist an; nötig ist hier "repo".
required_scopes=(repo)
scope_line=$(grep -i 'token scopes' <<<"$status" | head -n 1 || true)
if [ -z "$scope_line" ]; then
  echo "Abbruch: Die Berechtigungen (Scopes) der GitHub-Anmeldung lassen sich nicht ermitteln." >&2
  echo "Bitte nach docs/einrichtung.md mit 'gh auth login --web' anmelden. Es wurde nichts geändert." >&2
  exit 1
fi
missing=()
for scope in "${required_scopes[@]}"; do
  grep -q "'$scope'" <<<"$scope_line" || missing+=("$scope")
done
if [ "${#missing[@]}" -gt 0 ]; then
  echo "Abbruch: Der aktuellen GitHub-Anmeldung fehlt die Berechtigung: ${missing[*]}." >&2
  echo "Bitte neu anmelden (docs/einrichtung.md, Admin-Ablauf). Es wurde nichts geändert." >&2
  exit 1
fi

echo "1/5 Funktionen abschalten (Issues, Wiki, Projekte), nur Squash-Merge"
gh api -X PATCH "repos/$REPO" \
  -F has_issues=false -F has_wiki=false -F has_projects=false \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true >/dev/null

echo "2/5 Secret Scanning mit Push-Schutz"
gh api -X PATCH "repos/$REPO" --input - >/dev/null <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON

echo "3/5 Actions im öffentlichen Repo abschalten (es enthält keine Workflows, N-E4)"
gh api -X PUT "repos/$REPO/actions/permissions" -F enabled=false >/dev/null

echo "4/5 Rulesets (vier getrennte: Bypass gilt immer für alle Regeln eines Rulesets)"
# Namen der Vorgängerversion (Bypass für GitHub Actions, "Integration 15368"): müssen weg (N-E6).
OLD_NAMES=("main nur Actions und Marc" "Tags v* nur Actions und Marc")
EXPECTED_NAMES=("main nicht löschen" "Tags v* nicht löschen" "main nur Deploy-Key und Marc" "Tags v* nur Deploy-Key und Marc")
# Erlaubte Bypass-Liste der beiden "nur Deploy-Key und Marc"-Rulesets (sortiert, Art:ID).
EXPECTED_BYPASS="DeployKey:null,User:346895982"

list_rulesets() { gh api "repos/$REPO/rulesets" --jq '.[] | "\(.id)\t\(.name)"'; }
ruleset_id() { # Name -> ID (leer, wenn nicht vorhanden); liest $listing
  local id name
  while IFS=$'\t' read -r id name; do
    if [ "$name" = "$1" ]; then echo "$id"; return; fi
  done <<<"$listing"
}
apply_ruleset() {
  local file="$1" name="$2" existing
  existing=$(ruleset_id "$name")
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$REPO/rulesets/$existing" --input "$RULESET_DIR/$file" >/dev/null
  else
    gh api -X POST "repos/$REPO/rulesets" --input "$RULESET_DIR/$file" >/dev/null
  fi
}
listing=$(list_rulesets)
for old in "${OLD_NAMES[@]}"; do
  old_id=$(ruleset_id "$old")
  if [ -n "$old_id" ]; then gh api -X DELETE "repos/$REPO/rulesets/$old_id" >/dev/null; fi
done
listing=$(list_rulesets)
apply_ruleset main-no-delete.json "main nicht löschen"
apply_ruleset tags-no-delete.json "Tags v* nicht löschen"
apply_ruleset main-restrict.json "main nur Deploy-Key und Marc"
apply_ruleset tags-restrict.json "Tags v* nur Deploy-Key und Marc"

# Kontrolle: genau diese vier Rulesets, und die Bypass-Liste stimmt (nur Deploy-Key und Marc).
listing=$(list_rulesets)
found=$(cut -f2 <<<"$listing" | LC_ALL=C sort)
expected=$(printf '%s\n' "${EXPECTED_NAMES[@]}" | LC_ALL=C sort)
if [ "$found" != "$expected" ]; then
  echo "FEHLER: Im Repo gibt es andere Rulesets als erwartet. Erwartet:" >&2
  echo "$expected" >&2
  echo "Gefunden:" >&2
  echo "$found" >&2
  exit 1
fi
for name in "main nur Deploy-Key und Marc" "Tags v* nur Deploy-Key und Marc"; do
  bypass=$(gh api "repos/$REPO/rulesets/$(ruleset_id "$name")" \
    --jq '[.bypass_actors[] | "\(.actor_type):\(.actor_id)"] | sort | join(",")')
  if [ "$bypass" != "$EXPECTED_BYPASS" ]; then
    echo "FEHLER: Ruleset \"$name\" hat die falsche Bypass-Liste: '$bypass' (erwartet '$EXPECTED_BYPASS')." >&2
    exit 1
  fi
done

echo "5/5 Kontrolle: Actions sind aus"
enabled=$(gh api "repos/$REPO/actions/permissions" --jq .enabled)
if [ "$enabled" != "false" ]; then
  echo "FEHLER: Actions sind im öffentlichen Repo noch eingeschaltet (enabled=$enabled)." >&2
  exit 1
fi

echo "Fertig. Prüfen: https://github.com/$REPO/settings/rules"
