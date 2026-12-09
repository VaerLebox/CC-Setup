#!/usr/bin/env bash
# Räumt veraltete Agenten-Worktrees unter .claude/worktrees/agent-* auf.
# Aufruf aus dem Repo-Ordner (Linux/WSL/Git Bash):
#   bash scripts/cleanup-worktrees.sh           # Probelauf: zeigt nur, was passieren würde
#   bash scripts/cleanup-worktrees.sh --apply   # löscht die als "ENTFERNEN" markierten Worktrees
#
# Ein Worktree wird nur entfernt, wenn ALLE Bedingungen sicher erfüllt sind:
#   - Ordner liegt unter <Hauptrepo>/.claude/worktrees/agent-*, ist nicht gesperrt und nicht der aktuelle
#   - keine uncommitteten Änderungen (inkl. neuer Dateien) und keine ignorierten Dateien (z. B. .env),
#     ausser in klar wiederherstellbaren Ordnern (node_modules/, dist/, coverage/, .turbo/)
#   - alle Commits stecken schon in origin/main ODER auf einem Remote-Branch, den es nach
#     "git fetch --prune" noch gibt (schlägt der Abruf fehl, passiert nichts)
# Bei jedem Zweifel oder Git-Fehler bleibt der Worktree erhalten. Branches werden nie gelöscht,
# entfernt wird nur der Arbeitsordner (git worktree remove, ohne --force). Am Ende läuft git worktree prune.
# Hinweis: Branches, die per Squash-Merge eingegangen und danach auf dem Remote gelöscht wurden, bleiben
# immer erhalten (die Commits sind nicht in origin/main). Das ist sicher, räumt aber weniger auf.
# Mit CLEANUP_BASE_REF kann statt origin/main eine andere Basis gesetzt werden (für Tests).
# Bewusst OHNE -e: Jeder Git-Aufruf wird einzeln geprüft, und ein Fehler muss zu "BEHALTEN" führen,
# nicht zum Abbruch mitten in der Liste. Deshalb steht die Fehlerbehandlung explizit im Code.
set -uo pipefail

BASE_REF="${CLEANUP_BASE_REF:-origin/main}"
APPLY=0

case "${1:-}" in
  "") ;;
  --apply) APPLY=1 ;;
  *) echo "Aufruf: $0 [--apply]"; exit 2 ;;
esac
[ "$#" -le 1 ] || { echo "Aufruf: $0 [--apply]"; exit 2; }

git rev-parse --git-dir >/dev/null 2>&1 || { echo "Fehler: kein Git-Repo."; exit 1; }
git rev-parse --verify --quiet "$BASE_REF^{commit}" >/dev/null || {
  echo "Fehler: Basis $BASE_REF nicht gefunden (git fetch?). Nichts getan."
  exit 1
}

# Veraltete Remote-Referenzen würden gelöschte Remote-Branches als "gesichert" zählen.
git fetch --all --prune --quiet || {
  echo "Fehler: git fetch --prune fehlgeschlagen. Nichts getan."
  exit 1
}
git rev-parse --verify --quiet "$BASE_REF^{commit}" >/dev/null || {
  echo "Fehler: Basis $BASE_REF nicht gefunden nach fetch. Nichts getan."
  exit 1
}

LIST="$(git worktree list --porcelain)" || { echo "Fehler: Worktree-Liste nicht lesbar."; exit 1; }
MAIN_DIR="$(printf '%s\n' "$LIST" | sed -n '1s/^worktree //p')"
[ -n "$MAIN_DIR" ] || { echo "Fehler: Hauptordner nicht ermittelbar."; exit 1; }
CURRENT_DIR="$(git rev-parse --show-toplevel)" || exit 1

REMOVE=0
KEEP=0
FAILED=0
declare -a REMOVE_PATHS=()

# ignored_outside_regenerable <git-status-Ausgabe>: Exit 0, wenn eine ignorierte Datei (!!) ausserhalb
# der kleinen, festen Liste wiederherstellbarer Ordner liegt.
ignored_outside_regenerable() {
  local line entry
  while IFS= read -r line; do
    case "$line" in
      "!! "*) ;;
      *) continue ;;
    esac
    entry="${line#!! }"
    case "$entry" in
      node_modules/ | dist/ | coverage/ | .turbo/ | */node_modules/ | */dist/ | */coverage/ | */.turbo/) ;;
      *) return 0 ;;
    esac
  done <<<"$1"
  return 1
}

# verdict <Pfad> <HEAD> <gesperrt 0/1> <prunable 0/1>: setzt VERDICT (remove|keep) und REASON.
verdict() {
  local path="$1" head="$2" locked="$3" prunable="$4" status count rc
  VERDICT=keep
  case "$path" in
    "$MAIN_DIR"/.claude/worktrees/agent-*) ;;
    *) REASON="nicht unter .claude/worktrees/agent-*"; return ;;
  esac
  [ "$path" != "$CURRENT_DIR" ] || { REASON="aktueller Worktree"; return; }
  [ "$locked" -eq 0 ] || { REASON="gesperrt"; return; }
  [ "$prunable" -eq 0 ] || { REASON="Ordner fehlt (macht git worktree prune)"; return; }
  [ -n "$head" ] || { REASON="HEAD unbekannt"; return; }
  status="$(git -C "$path" status --porcelain --ignored 2>/dev/null)" || { REASON="git status fehlgeschlagen"; return; }
  if printf '%s\n' "$status" | grep -qv -e '^!! ' -e '^$'; then
    REASON="uncommittete Änderungen"
    return
  fi
  if ignored_outside_regenerable "$status"; then
    REASON="ignorierte Dateien (z. B. .env) vorhanden"
    return
  fi
  git merge-base --is-ancestor "$head" "$BASE_REF" 2>/dev/null
  rc=$?
  if [ "$rc" -eq 0 ]; then
    VERDICT=remove
    REASON="sauber, in $BASE_REF gemergt"
    return
  fi
  # Exit 1 heißt "kein Vorfahr"; alles andere (z. B. 128) ist ein Fehler.
  [ "$rc" -eq 1 ] || { REASON="Merge-Prüfung fehlgeschlagen"; return; }
  count="$(git rev-list --count "$head" --not --remotes 2>/dev/null)" || { REASON="Remote-Prüfung fehlgeschlagen"; return; }
  case "$count" in
    "" | *[!0-9]*) REASON="Remote-Prüfung unklar"; return ;;
  esac
  if [ "$count" -eq 0 ]; then
    VERDICT=remove
    REASON="sauber, alle Commits auf einem Remote-Branch"
  else
    REASON="$count nicht gepushte Commits"
  fi
}

process() {
  local path="$1" head="$2" branch="$3" locked="$4" prunable="$5"
  [ "$path" != "$MAIN_DIR" ] || return 0
  verdict "$path" "$head" "$locked" "$prunable"
  if [ "$VERDICT" = remove ]; then
    REMOVE=$((REMOVE + 1))
    REMOVE_PATHS+=("$path")
    echo "ENTFERNEN  $path [${branch:-detached}]: $REASON"
  else
    KEEP=$((KEEP + 1))
    echo "BEHALTEN   $path [${branch:-detached}]: $REASON"
  fi
}

path="" head="" branch="" locked=0 prunable=0
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    "worktree "*)
      path="${line#worktree }" head="" branch="" locked=0 prunable=0 ;;
    "HEAD "*) head="${line#HEAD }" ;;
    "branch "*) branch="${line#branch refs/heads/}" ;;
    locked*) locked=1 ;;
    prunable*) prunable=1 ;;
    "")
      [ -z "$path" ] || process "$path" "$head" "$branch" "$locked" "$prunable"
      path="" ;;
  esac
done <<<"$LIST"
[ -z "$path" ] || process "$path" "$head" "$branch" "$locked" "$prunable"

if [ "$APPLY" -eq 1 ]; then
  for p in "${REMOVE_PATHS[@]+"${REMOVE_PATHS[@]}"}"; do
    if git worktree remove "$p"; then
      echo "GELÖSCHT   $p"
    else
      echo "FEHLER     $p konnte nicht entfernt werden (bleibt bestehen)"
      FAILED=$((FAILED + 1))
    fi
  done
  git worktree prune -v || FAILED=$((FAILED + 1))
else
  git worktree prune --dry-run -v || FAILED=$((FAILED + 1))
fi

MODE="Probelauf"
[ "$APPLY" -eq 0 ] || MODE="angewendet"
echo "Zusammenfassung ($MODE): $REMOVE entfernbar, $KEEP behalten, $FAILED Fehler"
[ "$APPLY" -eq 1 ] || echo "Zum Löschen: --apply anhängen."
[ "$FAILED" -eq 0 ]
