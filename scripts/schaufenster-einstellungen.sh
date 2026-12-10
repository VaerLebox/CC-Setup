#!/usr/bin/env bash
# Richtet das Schaufenster-Repo auf GitHub ein (einmalig, braucht Admin-Rechte von Marc).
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

echo "1/6 Funktionen abschalten (Issues, Wiki, Projekte), nur Squash-Merge"
gh api -X PATCH "repos/$REPO" \
  -F has_issues=false -F has_wiki=false -F has_projects=false \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true >/dev/null

echo "2/6 Secret Scanning mit Push-Schutz"
gh api -X PATCH "repos/$REPO" --input - >/dev/null <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON

echo "3/6 Standard-Rechte des GITHUB_TOKEN nur lesend, Actions dürfen keine Pull Requests freigeben"
gh api -X PUT "repos/$REPO/actions/permissions/workflow" \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false >/dev/null

echo "4/6 Actions nur mit vollständigem Commit-SHA erlaubt"
gh api -X PUT "repos/$REPO/actions/permissions" \
  -F enabled=true -f allowed_actions=all -F sha_pinning_required=true >/dev/null

echo "5/6 Rulesets (vier getrennte: Bypass gilt immer für alle Regeln eines Rulesets)"
apply_ruleset() {
  local file="$1" name="$2" existing
  existing=$(gh api "repos/$REPO/rulesets" --jq ".[] | select(.name==\"$name\") | .id")
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$REPO/rulesets/$existing" --input "$RULESET_DIR/$file" >/dev/null
  else
    gh api -X POST "repos/$REPO/rulesets" --input "$RULESET_DIR/$file" >/dev/null
  fi
}
apply_ruleset main-no-delete.json "main nicht löschen"
apply_ruleset tags-no-delete.json "Tags v* nicht löschen"
apply_ruleset main-restrict.json "main nur Actions und Marc"
apply_ruleset tags-restrict.json "Tags v* nur Actions und Marc"

echo "6/6 GitHub Pages aus Branch main, Ordner /"
if ! gh api -X POST "repos/$REPO/pages" -f 'source[branch]=main' -f 'source[path]=/' >/dev/null 2>&1; then
  gh api -X PUT "repos/$REPO/pages" -f 'source[branch]=main' -f 'source[path]=/' >/dev/null 2>&1 \
    || echo "WARNUNG: Pages konnte nicht eingeschaltet werden (Branch main muss schon existieren). Bitte im Browser: Settings -> Pages." >&2
fi

echo "Fertig. Prüfen: https://github.com/$REPO/settings/rules"
