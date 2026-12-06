#!/usr/bin/env bash
# Richtet die GitHub-Einstellungen für dieses Repo ein (einmalig, braucht Admin-Rechte).
# Aufruf aus dem Repo-Ordner (Linux/WSL/Git Bash):  bash scripts/repo-einstellungen.sh
set -euo pipefail

REPO="${1:-VaerLebox/CC-Setup}"
RULESET_FILE="$(dirname "$0")/../.github/rulesets/main.json"

command -v gh >/dev/null || { echo "GitHub CLI (gh) fehlt. Installieren: https://cli.github.com"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Bitte zuerst anmelden: gh auth login"; exit 1; }

echo "1/6 Merge-Einstellungen: nur Squash, Auto-Merge an, Branches nach Merge löschen"
gh api -X PATCH "repos/$REPO" \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F allow_auto_merge=true -F delete_branch_on_merge=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY >/dev/null

echo "2/6 Secret Scanning mit Push-Schutz"
gh api -X PATCH "repos/$REPO" --input - >/dev/null <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON

echo "3/6 Dependabot-Warnungen und -Sicherheitsupdates"
gh api -X PUT "repos/$REPO/vulnerability-alerts" >/dev/null
gh api -X PUT "repos/$REPO/automated-security-fixes" >/dev/null

echo "4/6 Private Meldung von Sicherheitslücken"
gh api -X PUT "repos/$REPO/private-vulnerability-reporting" >/dev/null

echo "5/6 Workflows aus fremden Forks nur nach Freigabe"
gh api -X PUT "repos/$REPO/actions/permissions/fork-pr-contributor-approval" \
  -f approval_policy=all_external_contributors >/dev/null || echo "   (übersprungen: Einstellung hier nicht verfügbar)"

echo "6/6 Ruleset für main"
existing=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.name=="main schützen") | .id')
if [ -n "$existing" ]; then
  gh api -X PUT "repos/$REPO/rulesets/$existing" --input "$RULESET_FILE" >/dev/null
else
  gh api -X POST "repos/$REPO/rulesets" --input "$RULESET_FILE" >/dev/null
fi

echo "Fertig. Prüfen: https://github.com/$REPO/settings/rules"
