#!/usr/bin/env bash
# Richtet die GitHub-Einstellungen für dieses Repo ein (einmalig, braucht Admin-Rechte).
# Aufruf aus dem Repo-Ordner (Linux/WSL/Git Bash):  bash scripts/repo-einstellungen.sh
set -euo pipefail

REPO="${1:-VaerLebox/CC-Setup}"
RULESET_FILE="$(dirname "$0")/../.github/rulesets/main.json"

command -v gh >/dev/null || { echo "GitHub CLI (gh) fehlt. Installieren: https://cli.github.com"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Bitte zuerst anmelden: gh auth login"; exit 1; }

echo "1/7 Merge-Einstellungen: nur Squash, Auto-Merge an, Branches nach Merge löschen"
gh api -X PATCH "repos/$REPO" \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F allow_auto_merge=true -F delete_branch_on_merge=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY >/dev/null

echo "2/7 Secret Scanning mit Push-Schutz"
gh api -X PATCH "repos/$REPO" --input - >/dev/null <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON

echo "3/7 Dependabot-Warnungen und -Sicherheitsupdates"
gh api -X PUT "repos/$REPO/vulnerability-alerts" >/dev/null
gh api -X PUT "repos/$REPO/automated-security-fixes" >/dev/null

echo "4/7 Private Meldung von Sicherheitslücken"
gh api -X PUT "repos/$REPO/private-vulnerability-reporting" >/dev/null

echo "5/7 Workflows aus fremden Forks nur nach Freigabe"
gh api -X PUT "repos/$REPO/actions/permissions/fork-pr-contributor-approval" \
  -f approval_policy=all_external_contributors >/dev/null || echo "   (übersprungen: Einstellung hier nicht verfügbar)"

echo "6/7 Ruleset für main"
existing=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.name=="main schützen") | .id')
apply_ruleset() {
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$REPO/rulesets/$existing" --input "$1" >/dev/null
  else
    gh api -X POST "repos/$REPO/rulesets" --input "$1" >/dev/null
  fi
}
if ! err=$(apply_ruleset "$RULESET_FILE" 2>&1); then
  # Nur wenn GitHub den Bypass für Personen (actor_type User) ablehnt: Rolle Admin nehmen.
  # Jeder andere Fehler bricht ab.
  if ! grep -qiE "actor_type|bypass" <<<"$err"; then
    echo "Ruleset abgelehnt: $err" >&2
    exit 1
  fi
  command -v jq >/dev/null || { echo "Ruleset abgelehnt und jq fehlt für den Rückfall auf die Rolle Admin." >&2; exit 1; }
  echo "WARNUNG: GitHub hat den engeren Bypass (nur Marc als Person) abgelehnt." >&2
  echo "WARNUNG: Stattdessen wird die Rolle Admin als Bypass eingetragen." >&2
  echo "WARNUNG: 'Nur Marc darf umgehen' gilt erst, wenn Agenten die Bot-Identität nutzen (#28)." >&2
  echo "WARNUNG: Bis dahin kann jeder, der mit Marcs Zugang handelt (auch Agenten), den Schutz umgehen." >&2
  fallback=$(mktemp)
  trap 'rm -f "$fallback"' EXIT
  jq '.bypass_actors = [{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"pull_request"}]' \
    "$RULESET_FILE" > "$fallback"
  apply_ruleset "$fallback"
fi

echo "7/7 Ruleset für Release-Tags portfolio-v* (kein Bypass für niemanden)"
TAG_RULESET_FILE="$(dirname "$0")/../.github/rulesets/portfolio-tags.json"
tag_existing=$(gh api "repos/$REPO/rulesets" --jq '.[] | select(.name=="portfolio-Tags schützen") | .id')
if [ -n "$tag_existing" ]; then
  gh api -X PUT "repos/$REPO/rulesets/$tag_existing" --input "$TAG_RULESET_FILE" >/dev/null
else
  gh api -X POST "repos/$REPO/rulesets" --input "$TAG_RULESET_FILE" >/dev/null
fi

echo "Fertig. Prüfen: https://github.com/$REPO/settings/rules"

# Nur der Name des Secrets wird abgefragt und gezeigt, nie der Wert.
if names=$(gh api --paginate "repos/$REPO/actions/secrets" --jq '.secrets[].name' 2>/dev/null); then
  if grep -qx 'CLAUDE_CODE_OAUTH_TOKEN' <<<"$names"; then
    echo "OK: Secret CLAUDE_CODE_OAUTH_TOKEN ist vorhanden."
  else
    echo "WARNUNG: Secret CLAUDE_CODE_OAUTH_TOKEN fehlt. Bitte unter Settings -> Secrets and variables -> Actions neu anlegen." >&2
  fi
else
  echo "WARNUNG: Secrets konnten nicht abgefragt werden. Bitte im Browser prüfen, ob CLAUDE_CODE_OAUTH_TOKEN existiert." >&2
fi
