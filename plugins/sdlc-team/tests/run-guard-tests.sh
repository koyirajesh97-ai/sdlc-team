#!/usr/bin/env bash
# Usage: bash tests/run-guard-tests.sh scripts/deploy-guard.sh tests/guard-cases.txt   (needs jq)
#        SDLC_GUARD_AUTO_ENVS='dev|qa' bash tests/run-guard-tests.sh scripts/deploy-guard.sh tests/guard-auto-envs.txt
# Feeds each case through the deploy guard as a PreToolUse payload and checks ask/no-ask.
set -eu
if [ "$#" -lt 2 ] || [ ! -f "$1" ] || [ ! -r "$2" ]; then
  echo "Usage: $0 <deploy-guard.sh> <cases.txt> [nojq]" >&2
  exit 2
fi
command -v jq >/dev/null 2>&1 || { echo "jq is required to generate and validate fixtures" >&2; exit 2; }
G="$1"; CASES="$2"; MODE="${3:-jq}"
pass=0; fail=0
while IFS=$'\t' read -r exp cmd; do
  [ -z "$exp" ] && continue
  json=$(jq -nc --arg c "$cmd" '{tool_name:"Bash",tool_input:{command:$c,description:"x"}}')
  if [ "$MODE" = "nojq" ]; then
    out=$(printf '%s' "$json" | env PATH=/usr/bin/nojq:/bin bash -c 'hash -r; export PATH; bash "$0"' "$G" 2>&1)
  else
    out=$(printf '%s' "$json" | bash "$G")
  fi
  if [ -n "$out" ]; then got=ASK; else got=OK; fi
  if [ -n "$out" ] && ! printf '%s' "$out" | jq -e '.hookSpecificOutput.permissionDecision=="ask"' >/dev/null 2>&1; then
    got="BADJSON"
  fi
  if [ "$got" = "$exp" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL expected=$exp got=$got :: $cmd :: $out"; fi
done < "$CASES"
echo "pass=$pass fail=$fail"
[ "$pass" -gt 0 ] && [ "$fail" -eq 0 ]
