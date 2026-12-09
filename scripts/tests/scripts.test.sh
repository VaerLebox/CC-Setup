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
  unset GH_TOKEN GITHUB_TOKEN FAKE_SECRETS FAKE_SECRETS_FAIL FAKE_SECOND_ACCOUNT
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
}

test_wsl_second_account() {
  setup
  export FAKE_SECOND_ACCOUNT=1
  run 'j\nbot-token\n' "$WSL" test-bot "$BOT_EMAIL"
  check "wsl: zweites Konto wird erkannt" exit_is 1
  check "wsl: zweites Konto meldet keinen Erfolg" not_contains "OK: nur Bot"
  teardown
}

# --- n8n-schluessel-ablegen.sh ---

N8N="n8n-schluessel-ablegen.sh"

mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }

test_n8n_success() {
  setup
  run 'secret-key-123\n' "$N8N"
  local file="$HOME/.config/cc-setup/n8n.env"
  check "n8n: Erfolg" exit_is 0
  check "n8n: Schlüssel nicht in der Ausgabe" not_contains "secret-key-123"
  check "n8n: Ordner 700" test "$(mode_of "$HOME/.config/cc-setup")" = "700"
  check "n8n: Datei 600" test "$(mode_of "$file")" = "600"
  check "n8n: URL in Datei" grep -qx 'N8N_URL=http://127.0.0.1:5678' "$file"
  check "n8n: Schlüssel in Datei" grep -qx 'N8N_API_KEY=secret-key-123' "$file"
  teardown
}

test_n8n_overwrite_declined() {
  setup
  run 'first-key\n' "$N8N"
  run 'n\n' "$N8N"
  check "n8n: Nein bricht ab" exit_is 1
  check "n8n: Datei unverändert" grep -qx 'N8N_API_KEY=first-key' "$HOME/.config/cc-setup/n8n.env"
  teardown
}

test_n8n_overwrite_confirmed() {
  setup
  run 'first-key\n' "$N8N"
  run 'j\nsecond-key\n' "$N8N"
  check "n8n: Ja überschreibt" exit_is 0
  check "n8n: neuer Schlüssel in Datei" grep -qx 'N8N_API_KEY=second-key' "$HOME/.config/cc-setup/n8n.env"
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

  export FAKE_SECRETS="OTHER"
  run '' "$REPO_SCRIPT" org/repo
  check "repo: fehlendes Secret wird gemeldet" contains "CLAUDE_CODE_OAUTH_TOKEN fehlt"

  export FAKE_SECRETS_FAIL=1
  run '' "$REPO_SCRIPT" org/repo
  check "repo: Abfragefehler wird gemeldet" contains "Secrets konnten nicht abgefragt werden"
  teardown
}

for t in $(declare -F | awk '{print $3}' | grep '^test_'); do
  "$t"
done

echo "Skript-Tests: $PASSED bestanden, $FAILED fehlgeschlagen"
[ "$FAILED" -eq 0 ]
