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
  unset FAKE_LOGOUT_FAIL FAKE_LOGIN_FAIL FAKE_SCOPES
}

teardown() {
  rm -rf "$TMP"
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
  check "schaufenster: GITHUB_TOKEN nur lesend" grep -q 'default_workflow_permissions=read -F can_approve_pull_request_reviews=false' "$FAKE_STATE/calls"
  check "schaufenster: Actions per SHA fixiert" grep -q 'sha_pinning_required=true' "$FAKE_STATE/calls"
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
    check "ruleset $f: Bypass nur Actions und Marc" test "$(grep -c '"actor_type"' "$dir/$f.json")" = 2
    check "ruleset $f: ohne Löschen/Force-Push" test -z "$(grep -E 'deletion|non_fast_forward' "$dir/$f.json")"
  done
  for f in "main-no-delete:main nicht löschen" "tags-no-delete:Tags v* nicht löschen" \
    "main-restrict:main nur Actions und Marc" "tags-restrict:Tags v* nur Actions und Marc"; do
    check "ruleset ${f%%:*}: Name passt zum Skript" grep -qF "\"name\": \"${f#*:}\"" "$dir/${f%%:*}.json"
    check "ruleset ${f%%:*}: Name steht im Skript" grep -qF "${f#*:}" "$SCRIPTS_DIR/$SHOWCASE_SCRIPT"
  done
}

for t in $(declare -F | awk '{print $3}' | grep '^test_'); do
  "$t"
done

echo "Skript-Tests: $PASSED bestanden, $FAILED fehlgeschlagen"
[ "$FAILED" -eq 0 ]
