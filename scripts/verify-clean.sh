#!/usr/bin/env bash
# Clones the committed HEAD into a temporary directory and runs, for the server and the client,
# `npm ci`, lint, test, and (client only) typecheck and build, the same steps CI runs. Exits non-zero
# if any step fails. It exists because a run in the working tree can pass on things a fresh
# checkout does not have (hoisted types, leftover files, untracked files).
#
#   bash scripts/verify-clean.sh          # from anywhere inside the repository
#   KEEP=1 bash scripts/verify-clean.sh   # keep the temporary directory (its path is printed)
#   REF=<commit> bash scripts/verify-clean.sh   # test another commit (checked out in the temporary clone only)
#
# Only committed files are tested: it says so if the working tree has uncommitted changes.
set -u

ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)" || exit 2
TMP="$(mktemp -d "${TMPDIR:-/tmp}/verify-clean.XXXXXX")" || exit 2
LOGS="$TMP/logs"
mkdir -p "$LOGS"

cleanup() {
  if [ "${KEEP:-0}" = "1" ]; then
    printf 'kept: %s\n' "$TMP"
  else
    rm -rf "$TMP"
  fi
}
trap cleanup EXIT

if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
  printf 'note: the working tree has uncommitted changes; only committed files are tested.\n'
fi

git clone -q --no-hardlinks "$ROOT" "$TMP/repo" || { printf 'clone failed\n'; exit 2; }
if [ -n "${REF:-}" ]; then
  git -C "$TMP/repo" checkout -q "$REF" || { printf 'cannot check out %s\n' "$REF"; exit 2; }
fi
printf 'testing commit %s in a fresh clone\n' "$(git -C "$TMP/repo" rev-parse --short HEAD)"
printf 'node %s, npm %s\n' "$(node --version)" "$(npm --version)"

FAILED=0
SUMMARY=""

# step <project> <name> <command...>: runs in <project>, records the exit code, prints the log tail on failure.
step() {
  local project="$1" name="$2"
  shift 2
  local log="$LOGS/$project-$name.log"
  (cd "$TMP/repo/$project" && "$@") >"$log" 2>&1
  local code=$?
  SUMMARY="$SUMMARY$(printf '%-8s %-10s exit=%s' "$project" "$name" "$code")"$'\n'
  if [ "$code" -ne 0 ]; then
    FAILED=1
    printf '\n--- %s %s failed (exit %s); last 40 lines:\n' "$project" "$name" "$code"
    tail -n 40 "$log"
  fi
  return "$code"
}

for project in server client; do
  # without a clean install nothing else means anything
  if ! step "$project" ci npm ci; then continue; fi
  step "$project" lint npm run lint
  if [ "$project" = "server" ]; then
    NODE_ENV=test step "$project" test npm test
  else
    step "$project" test npm test
    step "$project" typecheck npm run typecheck
    step "$project" build npm run build
  fi
done

printf '\n%s' "$SUMMARY"
if [ "$FAILED" -ne 0 ]; then
  printf 'verify:clean FAILED\n'
  exit 1
fi
printf 'verify:clean passed\n'
