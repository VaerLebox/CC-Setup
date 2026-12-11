#!/usr/bin/env bash
# Tests für die Hilfsskripte in scripts/. Läuft mit:  bash scripts/tests/scripts.test.sh
# Jeder Test bekommt ein eigenes HOME und eine Fake-GitHub-CLI; echte Konten werden nie berührt.
set -u

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS_DIR="$(dirname "$TESTS_DIR")"
REAL_GIT="$(command -v git)"
export REAL_GIT
ORIGINAL_PATH="$PATH"

PASSED=0
FAILED=0
OUT=""
CODE=0

setup() {
  TMP="$(mktemp -d)"
  export HOME="$TMP/home"
  export FAKE_STATE="$TMP/state"
  mkdir -p "$HOME" "$FAKE_STATE"
  export GIT_CONFIG_NOSYSTEM=1
  export PATH="$TESTS_DIR/fake-bin:$ORIGINAL_PATH"
  unset XDG_CONFIG_HOME GH_TOKEN GITHUB_TOKEN FAKE_SECRETS FAKE_SECRETS_FAIL FAKE_SECOND_ACCOUNT
  unset FAKE_LOGOUT_FAIL FAKE_LOGIN_FAIL FAKE_SCOPES FAKE_ACTIONS_ENABLED FAKE_SECRET_SET_FAIL FAKE_PRIVATE FAKE_BYPASS
}

teardown() {
  rm -rf "$TMP"
  unset TMPDIR
}

# run <stdin-text> <Skript> [Argumente...]: setzt OUT (stdout+stderr) und CODE.
run() {
  local input="$1"
  shift
  OUT="$(printf '%b' "$input" | bash "$SCRIPTS_DIR/$1" "${@:2}" 2>&1)"
  CODE=$?
}

check() {
  local name="$1"
  shift
  if "$@"; then
    PASSED=$((PASSED + 1))
  else
    FAILED=$((FAILED + 1))
    echo "FEHLGESCHLAGEN: $name"
    echo "--- Ausgabe (Exit $CODE) ---"
    echo "$OUT"
    echo "---"
  fi
}

contains() { [[ "$OUT" == *"$1"* ]]; }
not_contains() { [[ "$OUT" != *"$1"* ]]; }
exit_is() { [ "$CODE" -eq "$1" ]; }
file_lacks() { ! grep -rqF -- "$1" "$2" 2>/dev/null; }
no_logout() { ! grep -q 'auth logout' "$FAKE_STATE/calls" 2>/dev/null; }

BOT_EMAIL="123+test-bot@users.noreply.github.com"
WSL="wsl-auf-bot-umstellen.sh"

# --- wsl-auf-bot-umstellen.sh ---

test_wsl_success() {
  setup
  "$REAL_GIT" config --file "$HOME/.gitconfig" credential.helper manager
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: Erfolg meldet OK" exit_is 0
  check "wsl: OK-Zeile" contains "OK: nur Bot angemeldet, Helper nur gh"
  check "wsl: Token nicht in der Ausgabe" not_contains "bot-token"
  check "wsl: Token nicht in Aufrufen" file_lacks "bot-token" "$FAKE_STATE/calls"
  check "wsl: Windows-Helper entfernt" file_lacks "manager" "$HOME/.gitconfig"
  check "wsl: Name gesetzt" test "$("$REAL_GIT" config --file "$HOME/.gitconfig" user.name)" = "test-bot"
  check "wsl: E-Mail gesetzt" test "$("$REAL_GIT" config --file "$HOME/.gitconfig" user.email)" = "$BOT_EMAIL"
  check "wsl: setup-git aufgerufen" grep -q 'auth setup-git' "$FAKE_STATE/calls"
  teardown
}

test_wsl_declined() {
  setup
  run 'n\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: Nein bricht ab" exit_is 1
  check "wsl: Nein meldet nicht ab" no_logout
  teardown
}

test_wsl_wrong_account_token() {
  setup
  "$REAL_GIT" config --file "$HOME/.gitconfig" credential.helper manager
  run 'j\nmarc-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: falsches Konto bricht ab" exit_is 1
  check "wsl: falsches Konto nennt Grund" contains "gehört zu 'marc'"
  check "wsl: falsches Konto meldet nicht ab" no_logout
  check "wsl: falsches Konto lässt Konfiguration" grep -q manager "$HOME/.gitconfig"
  teardown
}

test_wsl_rejected_token() {
  setup
  run 'j\nnonsense\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: abgelehnter Token bricht ab" exit_is 1
  check "wsl: abgelehnter Token meldet nicht ab" no_logout
  check "wsl: abgelehnter Token nicht in Ausgabe" not_contains "nonsense"
  teardown
}

test_wsl_empty_token() {
  setup
  run 'j\n\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: leerer Token bricht ab" exit_is 1
  check "wsl: leerer Token meldet nicht ab" no_logout
  teardown
}

test_wsl_bad_arguments() {
  setup
  run '' "$WSL" test-bot someone@example.com
  check "wsl: fremde E-Mail wird abgelehnt" exit_is 1
  run '' "$WSL"
  check "wsl: ohne Argumente wird abgelehnt" exit_is 1
  teardown
}

test_wsl_system_helper() {
  setup
  export PATH="$TESTS_DIR/fake-bin-system-helper:$PATH"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: System-Helper bricht ab" exit_is 1
  check "wsl: System-Helper nennt sudo-Befehl" contains "sudo git config --system --unset-all"
  check "wsl: System-Helper meldet nicht ab" no_logout
  teardown
}

test_wsl_env_token_set() {
  setup
  export GH_TOKEN=whatever
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: gesetztes GH_TOKEN bricht ab" exit_is 1
  check "wsl: gesetztes GH_TOKEN meldet nicht ab" no_logout
  teardown
  setup
  export GITHUB_TOKEN=whatever
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: gesetztes GITHUB_TOKEN bricht ab" exit_is 1
  check "wsl: gesetztes GITHUB_TOKEN meldet nicht ab" no_logout
  teardown
}

test_wsl_second_account() {
  setup
  export FAKE_SECOND_ACCOUNT=1
  printf 'marc-token' >"$FAKE_STATE/token"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: zweites Konto bricht ab" exit_is 1
  check "wsl: zweites Konto nennt nichts geändert" contains "Es wurde nichts geändert"
  check "wsl: zweites Konto meldet nicht ab" no_logout
  teardown
}

test_wsl_store_helper() {
  setup
  "$REAL_GIT" config --file "$HOME/.gitconfig" credential.helper store
  printf 'marc-token' >"$FAKE_STATE/token"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: store-Helper bricht ab" exit_is 1
  check "wsl: store-Helper nennt .git-credentials" contains ".git-credentials"
  check "wsl: store-Helper nennt nichts geändert" contains "Es wurde nichts geändert"
  check "wsl: store-Helper meldet nicht ab" no_logout
  check "wsl: store-Helper lässt Konfiguration" grep -q store "$HOME/.gitconfig"
  teardown
}

test_wsl_cache_helper() {
  setup
  "$REAL_GIT" config --file "$HOME/.gitconfig" credential.helper cache
  printf 'marc-token' >"$FAKE_STATE/token"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: cache-Helper bricht ab" exit_is 1
  check "wsl: cache-Helper nennt nichts geändert" contains "Es wurde nichts geändert"
  check "wsl: cache-Helper meldet nicht ab" no_logout
  teardown
}

test_wsl_duplicate_helper_key() {
  setup
  "$REAL_GIT" config --file "$HOME/.gitconfig" --add credential.helper manager
  "$REAL_GIT" config --file "$HOME/.gitconfig" --add credential.helper manager-core
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: doppelter Helper-Schlüssel klappt" exit_is 0
  check "wsl: doppelter Helper-Schlüssel entfernt manager" file_lacks "manager" "$HOME/.gitconfig"
  teardown
}

test_wsl_logout_failure() {
  setup
  export FAKE_LOGOUT_FAIL=1
  printf 'marc-token' >"$FAKE_STATE/token"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: Logout-Fehler bricht ab" exit_is 1
  check "wsl: Logout-Fehler nennt echte Ursache" contains "logout kaputt"
  check "wsl: Logout-Fehler behauptet nicht 'nicht angemeldet'" not_contains "war nicht angemeldet"
  teardown
}

test_wsl_bot_login_failure() {
  setup
  export FAKE_LOGIN_FAIL=1
  printf 'marc-token' >"$FAKE_STATE/token"
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: Bot-Login-Fehler bricht ab" exit_is 1
  check "wsl: Bot-Login-Fehler erklärt nächsten Schritt" contains "Starte das Skript noch einmal"
  check "wsl: Bot-Login-Fehler nennt Moderator" contains "Moderator"
  teardown
}

# --- n8n-schluessel-ablegen.sh ---

N8N="n8n-schluessel-ablegen.sh"

mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

test_n8n_success() {
  setup
  run 'FAKE_KEY_CCCCCCCCCCCCCCCCCCCC\n' "$N8N"
  local file="$HOME/.config/cc-setup/n8n.env"
  check "n8n: Erfolg" exit_is 0
  check "n8n: Schlüssel nicht in der Ausgabe" not_contains "FAKE_KEY_CCCCCCCCCCCCCCCCCCCC"
  check "n8n: Ordner 700" test "$(mode_of "$HOME/.config/cc-setup")" = "700"
  check "n8n: Datei 600" test "$(mode_of "$file")" = "600"
  check "n8n: URL in Datei" grep -qx 'N8N_URL=http://127.0.0.1:5678' "$file"
  check "n8n: Schlüssel in Datei" grep -qx 'N8N_API_KEY=FAKE_KEY_CCCCCCCCCCCCCCCCCCCC' "$file"
  teardown
}

test_n8n_overwrite_declined() {
  setup
  run 'FAKE_KEY_AAAAAAAAAAAAAAAAAAAAAAAA\n' "$N8N"
  run 'n\n' "$N8N"
  check "n8n: Nein bricht ab" exit_is 1
  check "n8n: Datei unverändert" grep -qx 'N8N_API_KEY=FAKE_KEY_AAAAAAAAAAAAAAAAAAAAAAAA' "$HOME/.config/cc-setup/n8n.env"
  teardown
}

test_n8n_overwrite_confirmed() {
  setup
  run 'FAKE_KEY_AAAAAAAAAAAAAAAAAAAAAAAA\n' "$N8N"
  run 'j\nFAKE_KEY_BBBBBBBBBBBBBBBBBBBBBBBB\n' "$N8N"
  check "n8n: Ja überschreibt" exit_is 0
  check "n8n: neuer Schlüssel in Datei" grep -qx 'N8N_API_KEY=FAKE_KEY_BBBBBBBBBBBBBBBBBBBBBBBB' "$HOME/.config/cc-setup/n8n.env"
  teardown
}

test_n8n_invalid_key() {
  setup
  run '\n' "$N8N"
  check "n8n: leerer Schlüssel bricht ab" exit_is 1
  check "n8n: leerer Schlüssel schreibt nichts" test ! -e "$HOME/.config/cc-setup/n8n.env"
  run 'two words\n' "$N8N"
  check "n8n: Schlüssel mit Leerzeichen bricht ab" exit_is 1
  check "n8n: Schlüssel mit Leerzeichen schreibt nichts" test ! -e "$HOME/.config/cc-setup/n8n.env"
  run 'short-key\n' "$N8N"
  check "n8n: zu kurzer Schlüssel bricht ab" exit_is 1
  check "n8n: zu kurzer Schlüssel schreibt nichts" test ! -e "$HOME/.config/cc-setup/n8n.env"
  run 'abcdefghij$(touch-x)abcdefghij\n' "$N8N"
  check "n8n: Sonderzeichen im Schlüssel brechen ab" exit_is 1
  run "abcdefghij'abcdefghij;abcdefghij\\n" "$N8N"
  check "n8n: Anführungszeichen im Schlüssel brechen ab" exit_is 1
  check "n8n: Sonderzeichen legen keinen Ordner an" test ! -e "$HOME/.config/cc-setup"
  teardown
}

test_n8n_folder_permissions_fixed() {
  setup
  mkdir -p "$HOME/.config/cc-setup"
  chmod 755 "$HOME/.config/cc-setup"
  run 'FAKE_KEY_CCCCCCCCCCCCCCCCCCCC\n' "$N8N"
  check "n8n: vorhandener Ordner Erfolg" exit_is 0
  check "n8n: vorhandener Ordner wird 700" test "$(mode_of "$HOME/.config/cc-setup")" = "700"
  teardown
}

test_n8n_folder_unchanged_on_abort() {
  setup
  mkdir -p "$HOME/.config/cc-setup"
  chmod 755 "$HOME/.config/cc-setup"
  run '\n' "$N8N"
  check "n8n: Abbruch bei leerem Schlüssel" exit_is 1
  check "n8n: Abbruch lässt Ordnerrechte" test "$(mode_of "$HOME/.config/cc-setup")" = "755"
  teardown
}

test_n8n_symlink_folder() {
  setup
  mkdir -p "$HOME/.config" "$TMP/elsewhere"
  ln -s "$TMP/elsewhere" "$HOME/.config/cc-setup"
  run 'FAKE_KEY_CCCCCCCCCCCCCCCCCCCC\n' "$N8N"
  check "n8n: Symlink-Ordner bricht ab" exit_is 1
  check "n8n: Symlink-Ordner nennt nichts geändert" contains "Es wurde nichts geändert"
  check "n8n: Symlink-Ziel bleibt leer" test -z "$(ls -A "$TMP/elsewhere")"
  teardown
}

# --- repo-einstellungen.sh (Secret-Prüfung am Ende) ---

REPO_SCRIPT="repo-einstellungen.sh"

test_repo_secret_reported() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SECRETS=$'OTHER\nCLAUDE_CODE_OAUTH_TOKEN'
  run '' "$REPO_SCRIPT" org/repo
  check "repo: vorhandenes Secret wird gemeldet" contains "OK: Secret CLAUDE_CODE_OAUTH_TOKEN ist vorhanden"
  check "repo: Erfolg-Exitcode" exit_is 0
  check "repo: Secrets mit --paginate abgefragt" grep -q 'api --paginate repos/org/repo/actions/secrets' "$FAKE_STATE/calls"

  export FAKE_SECRETS="OTHER"
  run '' "$REPO_SCRIPT" org/repo
  check "repo: fehlendes Secret wird gemeldet" contains "CLAUDE_CODE_OAUTH_TOKEN fehlt"

  export FAKE_SECRETS_FAIL=1
  run '' "$REPO_SCRIPT" org/repo
  check "repo: Abfragefehler wird gemeldet" contains "Secrets konnten nicht abgefragt werden"
  teardown
}

# --- Tag-Ruleset in repo-einstellungen.sh und schaufenster-einstellungen.sh ---

SHOWCASE_SCRIPT="schaufenster-einstellungen.sh"

test_repo_tag_ruleset_applied() {
  setup
  : >"$FAKE_STATE/token"
  run '' "$REPO_SCRIPT" org/repo
  check "repo: Tag-Ruleset wird angelegt" grep -q 'api -X POST repos/org/repo/rulesets --input .*portfolio-tags.json' "$FAKE_STATE/calls"
  teardown
}

test_showcase_needs_repo_argument() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org', 'repo'"
  run '' "$SHOWCASE_SCRIPT"
  check "schaufenster: ohne Repo-Argument Abbruch" exit_is 1
  check "schaufenster: Aufruf wird gezeigt" contains "Aufruf:"
  teardown
}

test_showcase_scope_check() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org'"
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: fehlender Scope bricht ab" exit_is 1
  check "schaufenster: fehlender Scope wird genannt" contains "fehlt die Berechtigung: repo"
  check "schaufenster: bei fehlendem Scope keine Änderung" test -z "$(grep -c 'api -X' "$FAKE_STATE/calls" | grep -v '^0$')"

  unset FAKE_SCOPES
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: unbekannte Scopes brechen ab" exit_is 1
  check "schaufenster: unbekannte Scopes werden gemeldet" contains "lassen sich nicht ermitteln"
  teardown
}

test_showcase_applies_settings() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org', 'repo'"
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: Erfolg-Exitcode" exit_is 0
  check "schaufenster: Issues/Wiki/Projekte aus" grep -q 'has_issues=false -F has_wiki=false -F has_projects=false' "$FAKE_STATE/calls"
  check "schaufenster: vier Rulesets" test "$(grep -c 'repos/org/showcase/rulesets --input' "$FAKE_STATE/calls")" = 4
  teardown
}

test_showcase_ruleset_files() {
  local dir="$SCRIPTS_DIR/../.github/rulesets/showcase" f
  for f in main-no-delete tags-no-delete; do
    check "ruleset $f: kein Bypass" grep -q '"bypass_actors": \[\]' "$dir/$f.json"
    check "ruleset $f: sperrt Löschen" grep -q '"deletion"' "$dir/$f.json"
    check "ruleset $f: sperrt Force-Push" grep -q '"non_fast_forward"' "$dir/$f.json"
  done
  for f in main-restrict tags-restrict; do
    check "ruleset $f: Bypass nur Deploy-Key und Marc" test "$(grep -c '"actor_type"' "$dir/$f.json")" = 2
    check "ruleset $f: ohne Löschen/Force-Push" test -z "$(grep -E 'deletion|non_fast_forward' "$dir/$f.json")"
  done
  for f in "main-no-delete:main nicht löschen" "tags-no-delete:Tags v* nicht löschen" \
    "main-restrict:main nur Deploy-Key und Marc" "tags-restrict:Tags v* nur Deploy-Key und Marc"; do
    check "ruleset ${f%%:*}: Name passt zum Skript" grep -qF "\"name\": \"${f#*:}\"" "$dir/${f%%:*}.json"
    check "ruleset ${f%%:*}: Name steht im Skript" grep -qF "${f#*:}" "$SCRIPTS_DIR/$SHOWCASE_SCRIPT"
  done
}

test_showcase_actions_off_no_pages() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org', 'repo'"
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: Actions werden abgeschaltet" grep -q 'actions/permissions -F enabled=false' "$FAKE_STATE/calls"
  check "schaufenster: kein Pages" file_lacks "/pages" "$FAKE_STATE/calls"
  export FAKE_ACTIONS_ENABLED=true
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: Actions noch an bricht ab" exit_is 1
  check "schaufenster: Actions noch an Meldung" contains "noch eingeschaltet"
  teardown
}

# Fake-Zustand der Rulesets im Schaufenster-Repo: Zeilen "ID<TAB>Name<TAB>Bypass".
seed_ruleset() { printf '%s\t%s\t%s\n' "$1" "$2" "${3:-}" >>"$FAKE_STATE/rulesets"; }

showcase_setup() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org', 'repo'"
}

test_showcase_removes_old_rulesets() {
  showcase_setup
  seed_ruleset 7 "main nur Actions und Marc" "Integration:15368,User:346895982"
  seed_ruleset 8 "Tags v* nur Actions und Marc" "Integration:15368,User:346895982"
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: alte Rulesets entfernt, Erfolg" exit_is 0
  check "schaufenster: altes main-Ruleset gelöscht" grep -q 'api -X DELETE repos/org/showcase/rulesets/7' "$FAKE_STATE/calls"
  check "schaufenster: altes Tag-Ruleset gelöscht" grep -q 'api -X DELETE repos/org/showcase/rulesets/8' "$FAKE_STATE/calls"
  check "schaufenster: danach genau vier Rulesets" test "$(wc -l <"$FAKE_STATE/rulesets" | tr -d ' ')" = 4
  check "schaufenster: kein Actions-Bypass übrig" file_lacks "Integration" "$FAKE_STATE/rulesets"
  teardown
}

test_showcase_rejects_unexpected_ruleset() {
  showcase_setup
  seed_ruleset 9 "fremdes Ruleset" ""
  run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: fremdes Ruleset bricht ab" exit_is 1
  check "schaufenster: fremdes Ruleset gemeldet" contains "fremdes Ruleset"
  teardown
}

test_showcase_rejects_wrong_bypass() {
  showcase_setup
  FAKE_BYPASS="DeployKey:null,Integration:15368,User:346895982" run '' "$SHOWCASE_SCRIPT" org/showcase
  check "schaufenster: falsche Bypass-Liste bricht ab" exit_is 1
  check "schaufenster: falsche Bypass-Liste gemeldet" contains "falsche Bypass-Liste"
  teardown
}

test_showcase_ruleset_deploy_key() {
  local dir="$SCRIPTS_DIR/../.github/rulesets/showcase" f
  for f in main-restrict tags-restrict; do
    check "ruleset $f: Bypass DeployKey" grep -q '"actor_type": "DeployKey"' "$dir/$f.json"
    check "ruleset $f: kein Integration-Bypass" file_lacks 'Integration' "$dir/$f.json"
    check "ruleset $f: Bypass nur Modus always" test "$(grep -c '"bypass_mode": "always"' "$dir/$f.json")" = 2
  done
  check "ruleset main-restrict: nur update" grep -q '{ "type": "update" }' "$dir/main-restrict.json"
  check "ruleset tags-restrict: nur creation" grep -q '{ "type": "creation" }' "$dir/tags-restrict.json"
}

# --- schaufenster-schluessel.sh (N-E6) ---

KEY_SCRIPT="schaufenster-schluessel.sh"

key_setup() {
  setup
  : >"$FAKE_STATE/token"
  export FAKE_SCOPES="'gist', 'read:org', 'repo'"
  export TMPDIR="$TMP/tmpdir"
  mkdir -p "$TMPDIR"
}

test_key_usage_and_scope() {
  key_setup
  run '' "$KEY_SCRIPT"
  check "schluessel: ohne Argumente Abbruch" exit_is 1
  run '' "$KEY_SCRIPT" setup org/pub 'org/pri;x'
  check "schluessel: ungültiger Repo-Name Abbruch" exit_is 1
  run '' "$KEY_SCRIPT" setup org/same org/same
  check "schluessel: gleiche Repos Abbruch" exit_is 1
  export FAKE_SCOPES="'gist'"
  run '' "$KEY_SCRIPT" setup org/pub org/pri
  check "schluessel: fehlender Scope bricht ab" exit_is 1
  check "schluessel: fehlender Scope ändert nichts" file_lacks "api -X" "$FAKE_STATE/calls"
  teardown
}

test_key_setup() {
  key_setup
  run '' "$KEY_SCRIPT" setup org/pub org/pri org/src
  check "schluessel: setup Erfolg" exit_is 0
  check "schluessel: Actions im öffentlichen Repo aus" grep -q 'api -X PUT repos/org/pub/actions/permissions -F enabled=false' "$FAKE_STATE/calls"
  check "schluessel: privates Repo nur lesend" grep -q 'repos/org/pri/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false' "$FAKE_STATE/calls"
  check "schluessel: privates Repo SHA-Pflicht" grep -q 'repos/org/pri/actions/permissions -F enabled=true -f allowed_actions=all -F sha_pinning_required=true' "$FAKE_STATE/calls"
  check "schluessel: Variable SOURCE_REPO" grep -q 'variable set SOURCE_REPO --repo org/pri --body org/src' "$FAKE_STATE/calls"
  check "schluessel: Variable TARGET_REPO" grep -q 'variable set TARGET_REPO --repo org/pri --body org/pub' "$FAKE_STATE/calls"
  check "schluessel: Deploy-Key mit Schreibrecht" grep -q 'api -X POST repos/org/pub/keys .*read_only=false' "$FAKE_STATE/calls"
  check "schluessel: Secret im privaten Repo" grep -q 'secret set PORTFOLIO_DEPLOY_KEY --repo org/pri' "$FAKE_STATE/calls"
  check "schluessel: privater Schlüssel ging an das Secret" grep -q 'BEGIN OPENSSH PRIVATE KEY' "$FAKE_STATE/secret-value"
  check "schluessel: öffentlicher Teil ist ed25519" grep -q 'ssh-ed25519 ' "$FAKE_STATE/calls"
  check "schluessel: kein lokaler Schlüssel übrig" test -z "$(ls -A "$TMPDIR")"
  check "schluessel: genau ein Deploy-Key" test "$(wc -l <"$FAKE_STATE/keys" | tr -d ' ')" = 1
  check "schluessel: Schlüssel nie in der Ausgabe" not_contains 'PRIVATE KEY'
  teardown
}

test_key_requires_private_repo() {
  key_setup
  FAKE_PRIVATE=false run '' "$KEY_SCRIPT" setup org/pub org/pri
  check "schluessel: öffentliches Privat-Repo bricht ab" exit_is 1
  check "schluessel: Privat-Repo-Meldung" contains "nicht als privat bestätigt"
  check "schluessel: nichts geändert" file_lacks "api -X" "$FAKE_STATE/calls"
  check "schluessel: kein Secret gesetzt" file_lacks "secret set" "$FAKE_STATE/calls"
  teardown
}

test_key_setup_refuses_existing_key() {
  key_setup
  echo 100 >"$FAKE_STATE/keys"
  run '' "$KEY_SCRIPT" setup org/pub org/pri
  check "schluessel: setup mit vorhandenem Key bricht ab" exit_is 1
  check "schluessel: setup mit vorhandenem Key ändert nichts" file_lacks "api -X" "$FAKE_STATE/calls"
  teardown
}

test_key_rotate() {
  key_setup
  printf '100\n101\n' >"$FAKE_STATE/keys"
  run '' "$KEY_SCRIPT" rotate org/pub org/pri
  check "schluessel: rotate Erfolg" exit_is 0
  check "schluessel: rotate löscht alten Key 100" grep -q 'api -X DELETE repos/org/pub/keys/100' "$FAKE_STATE/calls"
  check "schluessel: rotate löscht alten Key 101" grep -q 'api -X DELETE repos/org/pub/keys/101' "$FAKE_STATE/calls"
  check "schluessel: danach genau ein Key (der neue)" test "$(cat "$FAKE_STATE/keys")" = 4711
  check "schluessel: rotate trägt den neuen Key vor dem Löschen ein" test "$(grep -n 'api -X POST repos/org/pub/keys' "$FAKE_STATE/calls" | cut -d: -f1)" -lt "$(grep -n 'keys/100' "$FAKE_STATE/calls" | cut -d: -f1)"
  check "schluessel: kein lokaler Schlüssel übrig" test -z "$(ls -A "$TMPDIR")"
  teardown
  key_setup
  run '' "$KEY_SCRIPT" rotate org/pub org/pri
  check "schluessel: rotate ohne Key bricht ab" exit_is 1
  teardown
}

test_key_secret_failure_cleans_up() {
  key_setup
  export FAKE_SECRET_SET_FAIL=1
  run '' "$KEY_SCRIPT" setup org/pub org/pri
  check "schluessel: Secret-Fehler bricht ab" exit_is 1
  check "schluessel: Secret-Fehler entfernt neuen Key wieder" test ! -s "$FAKE_STATE/keys"
  check "schluessel: Secret-Fehler lässt keine lokalen Dateien" test -z "$(ls -A "$TMPDIR")"
  teardown
}

# --- Veröffentlichungs-Workflow: Schritt "Verify bundle" (P3-P7, Issue #79) ---
# Der Schritt wird aus der Workflow-Vorlage geschnitten und gegen ein lokal erzeugtes Bare-Repo
# mit guten und bösartigen Bundles ausgeführt.

WORKFLOW_TEMPLATE="$SCRIPTS_DIR/../.github/showcase/publish-portfolio.yml"
ASSEMBLE_SCRIPT="$SCRIPTS_DIR/../apps/n8n-portfolio/publish/assemble-release.mjs"
BOT_NAME='github-actions[bot]'
BOT_MAIL='41898282+github-actions[bot]@users.noreply.github.com'

# Schneidet den run-Block des Schritts "Verify bundle" aus der Vorlage (Einrückung 10 entfernen).
extract_verify_step() {
  awk '
    /^      - name: Verify bundle$/ { found = 1; next }
    found && !inrun && /^        run: \|$/ { inrun = 1; next }
    inrun && /^ *$/ { print ""; next }
    inrun && /^          / { print substr($0, 11); next }
    inrun { exit }
  ' "$WORKFLOW_TEMPLATE"
}

# Neues "öffentliches" Repo ($REMOTE, mit Commit auf main oder leer) und frischer Klon ($WORK).
publish_setup() {
  REMOTE="$TMP/remote.git"
  WORK="$TMP/work"
  VERIFY="$TMP/verify.sh"
  # Die Vorlage hat keinen Test-Haken: die feste GitHub-URL wird nur in dieser Kopie ersetzt.
  extract_verify_step | sed "s|^\( *url=\)\"https://github.com/\$TARGET_REPO.git\"|\1\"$REMOTE\"|" >"$VERIFY"
  grep -qF "url=\"$REMOTE\"" "$VERIFY" || { echo "FEHLER: URL in der Vorlage nicht gefunden" >&2; exit 1; }
  "$REAL_GIT" init -q --bare -b main "$REMOTE"
  if [ "${1:-}" != "empty" ]; then
    "$REAL_GIT" clone -q "$REMOTE" "$TMP/seed" 2>/dev/null
    echo old >"$TMP/seed/README.md"
    g "$TMP/seed" add --all
    g "$TMP/seed" commit -q -m "chore: seed"
    g "$TMP/seed" push -q origin HEAD:main
  fi
  rm -rf "$WORK"
  "$REAL_GIT" clone -q "$REMOTE" "$WORK" 2>/dev/null
  g "$WORK" checkout -q -b cand
}

# bot_commit <Nachricht> [Autor-Name]: Commit in $WORK, Standard-Identität ist der Bot.
bot_commit() {
  local name="${2:-$BOT_NAME}"
  GIT_AUTHOR_NAME="$name" GIT_AUTHOR_EMAIL="$BOT_MAIL" \
    GIT_COMMITTER_NAME="$BOT_NAME" GIT_COMMITTER_EMAIL="$BOT_MAIL" \
    "$REAL_GIT" -C "$WORK" -c commit.gpgsign=false commit -q "${@:3}" -m "$1"
}

make_bundle() {
  g "$WORK" update-ref refs/heads/release-candidate HEAD
  g "$WORK" bundle create "$TMP/release.bundle" refs/heads/release-candidate >/dev/null 2>&1
}

# run_verify <Version>: führt den Schritt in einem frischen Job-Ordner aus.
run_verify() {
  rm -rf "$TMP/job"
  mkdir -p "$TMP/job/bundle"
  cp "$TMP/release.bundle" "$TMP/job/bundle/release.bundle"
  OUT="$(cd "$TMP/job" && VERSION="$1" TARGET_REPO=org/repo bash "$VERIFY" 2>&1)"
  CODE=$?
}

# Gültiger Release-Inhalt wie ihn assemble-release.mjs liefert.
good_files() {
  echo '# showcase' >"$WORK/README.md"
  echo MIT >"$WORK/LICENSE"
  mkdir -p "$WORK/workflows/a-b"
  echo '{}' >"$WORK/workflows/a-b/workflow.json"
  g "$WORK" add --all
}

has_tag() { "$REAL_GIT" -C "$TMP/job/verify.git" tag --list "$1" | grep -qx "$1"; }

# bad_case <Name> <erwartete Meldung>: gemeinsame Prüfungen für abgelehnte Bundles.
bad_case() {
  run_verify 1.0.0
  check "verify: $1 wird abgelehnt" exit_is 1
  [ -z "${2:-}" ] || check "verify: $1 Meldung" contains "$2"
  check "verify: $1 setzt keinen Tag" test ! -d "$TMP/job/verify.git/refs/tags/v1.0.0"
}

test_verify_step_extracted() {
  setup
  check "verify: Schritt gefunden" test "$(extract_verify_step | wc -l)" -gt 30
  teardown
}

test_verify_good_bundle_on_main() {
  setup
  publish_setup
  mkdir "$TMP/artifact"
  echo '# showcase' >"$TMP/artifact/README.md"
  node "$ASSEMBLE_SCRIPT" --artifact "$TMP/artifact" --repo "$WORK" --version 1.2.3 --bundle "$TMP/release.bundle" >/dev/null 2>&1
  run_verify 1.2.3
  check "verify: gutes Bundle (vom echten Skript) wird akzeptiert" exit_is 0
  check "verify: Tag wird im Push-Job gesetzt" has_tag v1.2.3
  teardown
}

test_verify_good_first_release() {
  setup
  publish_setup empty
  good_files
  bot_commit "release: v1.0.0"
  make_bundle
  run_verify 1.0.0
  check "verify: erster Release ohne Eltern in leerem Repo" exit_is 0
  check "verify: erster Release setzt Tag" has_tag v1.0.0
  teardown
}

test_verify_rejects_extra_commit() {
  setup; publish_setup; good_files; bot_commit "release: v1.0.0"
  echo more >>"$WORK/README.md"; g "$WORK" add --all; bot_commit "release: v1.0.0"
  make_bundle
  bad_case "zwei Commits" "exactly one commit on top of main"
  teardown
}

test_verify_rejects_foreign_parent() {
  setup; publish_setup
  g "$WORK" commit -q --allow-empty -m "chore: unpublished"
  good_files; bot_commit "release: v1.0.0"; make_bundle
  bad_case "fremder Elternteil" "exactly one commit on top of main"
  teardown
}

test_verify_rejects_root_commit_when_main_exists() {
  setup; publish_setup
  g "$WORK" checkout -q --orphan fresh
  good_files; bot_commit "release: v1.0.0"; make_bundle
  bad_case "Wurzel-Commit bei vorhandenem main" "exactly one commit on top of main"
  teardown
}

test_verify_rejects_workflow_file() {
  setup; publish_setup; good_files
  mkdir -p "$WORK/.github/workflows"
  echo 'on: push' >"$WORK/.github/workflows/x.yml"
  g "$WORK" add --all; bot_commit "release: v1.0.0"; make_bundle
  bad_case ".github/workflows" "showcase file set"
  teardown
}

test_verify_rejects_symlink() {
  local blob
  setup; publish_setup; good_files
  blob=$(printf '/etc/passwd' | g "$WORK" hash-object -w --stdin)
  g "$WORK" update-index --add --cacheinfo "120000,$blob,link.md"
  bot_commit "release: v1.0.0"; make_bundle
  bad_case "Symlink" "only regular files"
  teardown
}

test_verify_rejects_executable() {
  setup; publish_setup; good_files
  g "$WORK" update-index --chmod=+x LICENSE
  bot_commit "release: v1.0.0"; make_bundle
  bad_case "ausführbare Datei" "only regular files"
  teardown
}

test_verify_rejects_wrong_author() {
  setup; publish_setup; good_files
  bot_commit "release: v1.0.0" "Marc"; make_bundle
  bad_case "falscher Autor" "must be the bot"
  teardown
}

test_verify_rejects_wrong_message() {
  setup; publish_setup; good_files
  bot_commit "release: v1.0.0

Source: abc"; make_bundle
  bad_case "Nachricht mit Zusatz" "commit message must be exactly"
  teardown
}

test_verify_rejects_submodule() {
  local sha
  setup; publish_setup; good_files
  sha=$(g "$WORK" rev-parse HEAD)
  g "$WORK" update-index --add --cacheinfo "160000,$sha,sub"
  bot_commit "release: v1.0.0"; make_bundle
  bad_case "Submodul-Eintrag" "only regular files"
  teardown
}

test_verify_rejects_gpgsig_header() {
  local tree parent commit
  setup; publish_setup; good_files
  tree=$(g "$WORK" write-tree)
  parent=$(g "$WORK" rev-parse HEAD)
  commit=$(printf 'tree %s\nparent %s\nauthor %s <%s> 1700000000 +0000\ncommitter %s <%s> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n fake\n -----END PGP SIGNATURE-----\n\nrelease: v1.0.0\n' \
    "$tree" "$parent" "$BOT_NAME" "$BOT_MAIL" "$BOT_NAME" "$BOT_MAIL" | g "$WORK" hash-object -t commit -w --stdin)
  g "$WORK" update-ref refs/heads/release-candidate "$commit"
  g "$WORK" bundle create "$TMP/release.bundle" refs/heads/release-candidate >/dev/null 2>&1
  bad_case "Commit mit gpgsig-Header" "unexpected header lines"
  teardown
}

test_verify_template_has_no_test_hook() {
  check "verify: Vorlage ohne TARGET_URL" file_lacks "TARGET_URL" "$WORKFLOW_TEMPLATE"
}

test_verify_rejects_existing_tag() {
  setup; publish_setup; good_files; bot_commit "release: v1.0.0"
  g "$REMOTE" tag v1.0.0 main; make_bundle
  bad_case "vorhandener Tag" "already exists"
  teardown
}

test_verify_rejects_big_or_broken_bundle() {
  setup; publish_setup; good_files; bot_commit "release: v1.0.0"; make_bundle
  head -c 26214401 /dev/zero >"$TMP/release.bundle"
  bad_case "Bundle über 25 MB" "larger than 25 MB"
  echo garbage >"$TMP/release.bundle"
  bad_case "kaputtes Bundle" ""
  teardown
}

test_verify_rejects_bad_version() {
  local version
  setup; publish_setup; good_files; bot_commit "release: v1.0.0"; make_bundle
  for version in "1.0" "1.0.0;id" "v1.0.0" "01.0.0"; do
    run_verify "$version"
    check "verify: Version '$version' wird abgelehnt" exit_is 1
  done
  teardown
}

# Sub-Workflow-Dateien (ADR 0006, U9): die neue Regel lässt sie zu, die alte Regel bricht sicher ab.
sub_files() {
  good_files
  echo '{}' >"$WORK/workflows/a-b/sub-x.json"
  echo png >"$WORK/workflows/a-b/screenshot-sub-x.png"
  g "$WORK" add --all
}

test_verify_accepts_sub_workflow_files() {
  setup; publish_setup; sub_files; bot_commit "release: v1.0.0"; make_bundle
  run_verify 1.0.0
  check "verify: sub-x.json und screenshot-sub-x.png werden akzeptiert" exit_is 0
  teardown
}

test_verify_old_rule_aborts_on_sub_workflow() {
  local old_rule main_before
  setup; publish_setup; sub_files; bot_commit "release: v1.0.0"; make_bundle
  old_rule='path_pattern='"'"'^(README\.md|LICENSE|CHANGELOG\.md|workflows/[a-z0-9-]+/(workflow\.json|README\.md|screenshot\.png))$'"'"
  while IFS= read -r line; do
    case "$line" in path_pattern=*) printf '%s\n' "$old_rule" ;; *) printf '%s\n' "$line" ;; esac
  done <"$VERIFY" >"$VERIFY.old"
  mv "$VERIFY.old" "$VERIFY"
  grep -qF "$old_rule" "$VERIFY" || { echo "FEHLER: alte Regel nicht eingesetzt" >&2; exit 1; }
  main_before=$("$REAL_GIT" -C "$REMOTE" rev-parse main)
  run_verify 1.0.0
  check "verify: alte Regel bricht bei Sub-Workflow-Dateien ab" exit_is 1
  check "verify: alte Regel nennt den Pfad" contains "path not in the showcase file set: workflows/a-b/"
  check "verify: alte Regel setzt keinen Tag" test ! -d "$TMP/job/verify.git/refs/tags/v1.0.0"
  check "verify: alte Regel ändert das Ziel-Repo nicht" test "$("$REAL_GIT" -C "$REMOTE" rev-parse main)" = "$main_before"
  check "verify: alte Regel legt keinen Tag im Ziel-Repo an" test -z "$("$REAL_GIT" -C "$REMOTE" tag --list)"
  teardown
}

# --- cleanup-worktrees.sh ---

CLEANUP="cleanup-worktrees.sh"

# g <Ordner> <git-Argumente...>: echtes git mit festem Autor, ohne Benutzerkonfiguration.
g() {
  local dir="$1"
  shift
  "$REAL_GIT" -C "$dir" -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false "$@"
}

# Baut origin (bare) + Hauptrepo mit einem Commit auf main unter $TMP/repo.
cleanup_repo() {
  REPO="$TMP/repo"
  "$REAL_GIT" init -q --bare -b main "$TMP/origin.git"
  "$REAL_GIT" init -q -b main "$REPO"
  g "$REPO" remote add origin "$TMP/origin.git"
  g "$REPO" commit -q --allow-empty -m base
  g "$REPO" push -q origin main
  g "$REPO" fetch -q origin
  mkdir -p "$REPO/.claude/worktrees"
}

# add_wt <Name> <Branch>: neuer Worktree agent-<Name> auf neuem Branch ab main.
add_wt() {
  g "$REPO" worktree add -q -b "$2" "$REPO/.claude/worktrees/agent-$1" main
}

# run_cleanup [Argumente...]: Skript aus dem Hauptrepo heraus starten.
run_cleanup() {
  OUT="$(cd "$REPO" && bash "$SCRIPTS_DIR/$CLEANUP" "$@" 2>&1)"
  CODE=$?
}

wt_exists() { [ -d "$REPO/.claude/worktrees/agent-$1" ]; }
wt_gone() { ! wt_exists "$1"; }

test_cleanup_selection() {
  setup
  cleanup_repo
  add_wt merged b-merged
  add_wt dirty b-dirty
  echo x >"$REPO/.claude/worktrees/agent-dirty/new.txt"
  add_wt unpushed b-unpushed
  g "$REPO/.claude/worktrees/agent-unpushed" commit -q --allow-empty -m local-only
  add_wt pushed b-pushed
  g "$REPO/.claude/worktrees/agent-pushed" commit -q --allow-empty -m on-remote
  g "$REPO/.claude/worktrees/agent-pushed" push -q origin b-pushed
  add_wt locked b-locked
  g "$REPO" worktree lock "$REPO/.claude/worktrees/agent-locked"
  g "$REPO" worktree add -q --detach "$TMP/outside" main

  run_cleanup
  check "cleanup: Probelauf Exit 0" exit_is 0
  check "cleanup: sauber+gemergt wird markiert" contains "ENTFERNEN  $REPO/.claude/worktrees/agent-merged"
  check "cleanup: schmutzig bleibt" contains "BEHALTEN   $REPO/.claude/worktrees/agent-dirty [b-dirty]: uncommittete Änderungen"
  check "cleanup: ungepusht bleibt" contains "BEHALTEN   $REPO/.claude/worktrees/agent-unpushed [b-unpushed]: 1 nicht gepushte Commits"
  check "cleanup: gepusht wird markiert" contains "ENTFERNEN  $REPO/.claude/worktrees/agent-pushed"
  check "cleanup: gesperrt bleibt" contains "agent-locked [b-locked]: gesperrt"
  check "cleanup: fremder Ordner bleibt" contains "nicht unter .claude/worktrees/agent-*"
  check "cleanup: Zusammenfassung" contains "2 entfernbar, 4 behalten, 0 Fehler"
  check "cleanup: Probelauf löscht nichts" wt_exists merged

  run_cleanup --apply
  check "cleanup: apply Exit 0" exit_is 0
  check "cleanup: gemergt gelöscht" wt_gone merged
  check "cleanup: gepusht gelöscht" wt_gone pushed
  check "cleanup: schmutzig bleibt nach apply" wt_exists dirty
  check "cleanup: ungepusht bleibt nach apply" wt_exists unpushed
  check "cleanup: gesperrt bleibt nach apply" wt_exists locked
  check "cleanup: Branch bleibt erhalten" g "$REPO" rev-parse --verify -q refs/heads/b-merged >/dev/null
  teardown
}

test_cleanup_detached_and_current() {
  setup
  cleanup_repo
  g "$REPO" worktree add -q --detach "$REPO/.claude/worktrees/agent-det" main
  g "$REPO" worktree add -q --detach "$REPO/.claude/worktrees/agent-detnew" main
  g "$REPO/.claude/worktrees/agent-detnew" commit -q --allow-empty -m lost
  run_cleanup
  check "cleanup: detached gemergt wird markiert" contains "ENTFERNEN  $REPO/.claude/worktrees/agent-det [detached]"
  check "cleanup: detached mit Commit bleibt" contains "agent-detnew [detached]: 1 nicht gepushte Commits"

  OUT="$(cd "$REPO/.claude/worktrees/agent-det" && bash "$SCRIPTS_DIR/$CLEANUP" --apply 2>&1)"
  CODE=$?
  check "cleanup: aktueller Worktree bleibt" wt_exists det
  check "cleanup: aktueller Worktree gemeldet" contains "agent-det [detached]: aktueller Worktree"
  teardown
}

test_cleanup_fail_safe() {
  setup
  cleanup_repo
  add_wt merged b-merged
  run_cleanup --bogus
  check "cleanup: unbekannte Option Exit 2" exit_is 2
  CLEANUP_BASE_REF=origin/gibtsnicht run_cleanup --apply
  check "cleanup: fehlende Basis bricht ab" exit_is 1
  check "cleanup: fehlende Basis löscht nichts" wt_exists merged
  rm -rf "$REPO/.claude/worktrees/agent-merged/.git"
  run_cleanup --apply
  check "cleanup: kaputter Worktree bleibt" contains "BEHALTEN"
  check "cleanup: kaputter Worktree nicht gelöscht" wt_exists merged
  teardown
}

test_cleanup_ignored_files() {
  setup
  cleanup_repo
  printf '.env\nnode_modules/\n' >"$REPO/.gitignore"
  g "$REPO" add .gitignore
  g "$REPO" commit -q -m ignore
  g "$REPO" push -q origin main
  add_wt env b-env
  add_wt mods b-mods
  echo secret >"$REPO/.claude/worktrees/agent-env/.env"
  mkdir "$REPO/.claude/worktrees/agent-mods/node_modules"
  echo x >"$REPO/.claude/worktrees/agent-mods/node_modules/a.js"
  run_cleanup --apply
  check "cleanup: ignorierte .env bleibt" contains "agent-env [b-env]: ignorierte Dateien"
  check "cleanup: .env-Worktree nicht gelöscht" wt_exists env
  check "cleanup: nur node_modules wird gelöscht" wt_gone mods
  teardown
}

test_cleanup_stale_remote_ref() {
  setup
  cleanup_repo
  g "$REPO" worktree add -q --detach "$REPO/.claude/worktrees/agent-gone" main
  g "$REPO/.claude/worktrees/agent-gone" commit -q --allow-empty -m only-on-deleted
  g "$REPO/.claude/worktrees/agent-gone" push -q origin HEAD:refs/heads/tmp-branch
  g "$REPO" fetch -q origin
  g "$REPO" push -q origin --delete tmp-branch
  run_cleanup --apply
  check "cleanup: gelöschter Remote-Branch zählt nicht" contains "agent-gone [detached]: 1 nicht gepushte Commits"
  check "cleanup: Commit nur auf gelöschtem Remote bleibt" wt_exists gone
  teardown
}

test_cleanup_fetch_failure() {
  setup
  cleanup_repo
  add_wt merged b-merged
  g "$REPO" remote set-url origin "$TMP/gibtsnicht.git"
  run_cleanup --apply
  check "cleanup: fetch-Fehler Exit 1" exit_is 1
  check "cleanup: fetch-Fehler löscht nichts" wt_exists merged
  teardown
}

test_cleanup_path_with_spaces() {
  setup
  cleanup_repo
  g "$REPO" worktree add -q --detach "$REPO/.claude/worktrees/agent-with space" main
  run_cleanup --apply
  check "cleanup: Pfad mit Leerzeichen Exit 0" exit_is 0
  check "cleanup: Pfad mit Leerzeichen gelöscht" test ! -d "$REPO/.claude/worktrees/agent-with space"
  teardown
}

for t in $(declare -F | awk '{print $3}' | grep '^test_'); do
  "$t"
done

echo "Skript-Tests: $PASSED bestanden, $FAILED fehlgeschlagen"
[ "$FAILED" -eq 0 ]
