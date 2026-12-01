#!/usr/bin/env bash
# sdlc-team budget guard — PreToolUse hook on the Agent (Task) tool.
#
# If docs/sdlc/budget.json sets "usd_limit" (> 0) and the team's estimated spend in
# docs/sdlc/activity.jsonl has reached it, Claude Code asks you before starting another
# agent. Raise the limit in budget.json (or answer yes) to keep going.
# Spend = sum of subagent usage events + the latest cumulative usage per lead session.

proj="${CLAUDE_PROJECT_DIR:-$(pwd)}"
b="$proj/docs/sdlc/budget.json"; log="$proj/docs/sdlc/activity.jsonl"
[ -f "$b" ] && [ -f "$log" ] || exit 0
limit="$(tr -d '\n ' < "$b" | sed -n 's/.*"usd_limit":\([0-9.]*\).*/\1/p')"
[ -n "$limit" ] || exit 0
awk -v lim="$limit" 'BEGIN { exit !(lim > 0) }' || exit 0

spent="$(awk '
  function str(key,   p, s) { p = index($0, key); if (!p) return ""; s = substr($0, p + length(key)); if (match(s, /^"[^"]*"/)) return substr(s, 2, RLENGTH - 2); return "" }
  function num(key,   p, s) { p = index($0, key); if (!p) return 0; s = substr($0, p + length(key)); if (match(s, /^[0-9.]+/)) return substr(s, 1, RLENGTH) + 0; return 0 }
  { gsub(/":[ \t]+/, "\":"); gsub(/,[ \t]+"/, ",\"") }
  index($0, "\"type\":\"usage\"") == 0 { next }
  {
    c = num("\"cost_usd\":")
    if (index($0, "\"cumulative\":true")) { lead[str("\"session_id\":")] = c } else { sub_total += c }
  }
  END { t = sub_total; for (k in lead) t += lead[k]; printf "%.2f", t }
' "$log")"

if awk -v s="$spent" -v l="$limit" 'BEGIN { exit !(s >= l) }'; then
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"sdlc-team budget reached: about $%s of the $%s limit in docs/sdlc/budget.json (API-equivalent estimate). Approve to start this agent anyway, or raise usd_limit."}}\n' "$spent" "$limit"
fi
exit 0
