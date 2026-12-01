#!/usr/bin/env bash
# sdlc-team usage tracker — hook for SubagentStart, SubagentStop, UserPromptSubmit and Stop.
#
# Records real working time and token usage for every teammate in projects that use the
# SDLC team (a docs/sdlc/ folder exists). Appends "run" and "usage" events to
# docs/sdlc/activity.jsonl, which the dashboard turns into hours, tokens, cost and budget.
#
#   SubagentStart     -> remembers the start time, logs {"type":"run","data":{"phase":"start"}}
#   SubagentStop      -> sums the subagent transcript's token usage, logs a "usage" event
#   UserPromptSubmit  -> remembers when the delivery lead's turn started
#   Stop              -> logs the delivery lead's turn time and the session's cumulative tokens
#
# Never prints to stdout and always exits 0, so it can't block or change a turn.
# Cost is an API-equivalent estimate from per-model prices (override in docs/sdlc/budget.json).

exec 1>/dev/null
proj="${CLAUDE_PROJECT_DIR:-$(pwd)}"
sdlc="$proj/docs/sdlc"
[ -d "$sdlc" ] || exit 0
input="$(cat)"
state="$sdlc/.runs"; mkdir -p "$state" 2>/dev/null || exit 0
log="$sdlc/activity.jsonl"

field() { # field <name> — first "name":"value" string in the hook input
  printf '%s' "$input" | tr -d '\n' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | head -n 1 | sed 's/\\\\/\\/g'
}
expand() { case "$1" in "~/"*) printf '%s' "$HOME/${1#\~/}" ;; *) printf '%s' "$1" ;; esac; }
now() { date +%s; }
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }
safe() { printf '%s' "$1" | tr -c 'A-Za-z0-9._:-' '_' ; }

event="$(field hook_event_name)"
agent_id="$(field agent_id)"
agent_type="$(field agent_type)"
session="$(field session_id)"
role="${agent_type##*:}"; [ -z "$role" ] && role="helper"

# price table, USD per million tokens: input output cache_write cache_read (overridable)
price() { # price <model> -> "in out cw cr"
  local m="$1" b="$sdlc/budget.json" fam=""
  case "$m" in *opus*) fam=opus ;; *sonnet*) fam=sonnet ;; *haiku*) fam=haiku ;; *fable*|*mythos*) fam=fable ;; *) fam=sonnet ;; esac
  if [ -f "$b" ]; then
    local line; line="$(tr -d '\n ' < "$b" | sed -n "s/.*\"$fam\":\[\([0-9.]*\),\([0-9.]*\),\([0-9.]*\),\([0-9.]*\)\].*/\1 \2 \3 \4/p")"
    [ -n "$line" ] && { echo "$line"; return; }
  fi
  case "$fam" in
    opus) echo "4 20 5 0.2" ;; sonnet) echo "2 10 2.5 0.1" ;; haiku) echo "0.1 0.5 0.125 0.01" ;; fable) echo "8 40 10 0.2" ;;
  esac
}

sum_usage() { # sum_usage <transcript> -> "input output cache_write cache_read messages model"
  [ -f "$1" ] || { echo "0 0 0 0 0 unknown"; return; }
  awk '
    function num(key,   p, s) { p = index($0, key); if (!p) return 0; s = substr($0, p + length(key)); if (match(s, /^[0-9]+/)) return substr(s, 1, RLENGTH) + 0; return 0 }
    index($0, "\"usage\"") == 0 { next }
    {
      id = ""
      if (match($0, /"id":"msg_[^"]*"/)) id = substr($0, RSTART, RLENGTH)
      if (id != "" && (id in seen)) next
      if (id != "") seen[id] = 1
      i += num("\"input_tokens\":"); o += num("\"output_tokens\":")
      w += num("\"cache_creation_input_tokens\":"); r += num("\"cache_read_input_tokens\":")
      if (match($0, /"model":"[^"]*"/)) { mm = substr($0, RSTART + 9, RLENGTH - 10); if (mm != "<synthetic>") model = mm }
      n++
    }
    END { if (model == "") model = "unknown"; printf "%d %d %d %d %d %s\n", i, o, w, r, n, model }
  ' "$1"
}

cost() { # cost in out cw cr model -> USD with 4 decimals
  set -- "$1" "$2" "$3" "$4" "$(price "$5")"
  # shellcheck disable=SC2086
  awk -v i="$1" -v o="$2" -v w="$3" -v r="$4" -v p="$5" 'BEGIN { split(p, a, " "); printf "%.4f", (i*a[1] + o*a[2] + w*a[3] + r*a[4]) / 1000000 }'
}

human() { awk -v s="$1" 'BEGIN { if (s >= 3600) printf "%dh %dm", s/3600, (s%3600)/60; else if (s >= 60) printf "%dm %ds", s/60, s%60; else printf "%ds", s }'; }
ktok() { awk -v t="$1" 'BEGIN { if (t >= 1000000) printf "%.1fM", t/1000000; else if (t >= 1000) printf "%.1fk", t/1000; else printf "%d", t }'; }

case "$event" in
  SubagentStart)
    [ -n "$agent_id" ] || exit 0
    echo "$(now) $agent_type" > "$state/$(safe "$agent_id")"
    printf '{"ts":"%s","actor":"%s","type":"run","title":"%s started","data":{"phase":"start","agent_id":"%s","agent_type":"%s"}}\n' \
      "$(ts)" "$role" "$role" "$(safe "$agent_id")" "$agent_type" >> "$log"
    ;;
  SubagentStop)
    [ -n "$agent_id" ] || exit 0
    f="$state/$(safe "$agent_id")"; dur=0
    if [ -f "$f" ]; then start="$(cut -d' ' -f1 < "$f")"; dur=$(( $(now) - start )); rm -f "$f"; fi
    tp="$(expand "$(field agent_transcript_path)")"
    set -- $(sum_usage "$tp"); in=$1; out=$2; cw=$3; cr=$4; msgs=$5; model=$6
    usd="$(cost "$in" "$out" "$cw" "$cr" "$model")"
    total=$(( in + out + cw + cr ))
    printf '{"ts":"%s","actor":"%s","type":"usage","title":"%s worked %s, %s tokens","data":{"agent_id":"%s","agent_type":"%s","model":"%s","input":%d,"output":%d,"cache_write":%d,"cache_read":%d,"messages":%d,"duration_s":%d,"cost_usd":%s}}\n' \
      "$(ts)" "$role" "$role" "$(human "$dur")" "$(ktok "$total")" "$(safe "$agent_id")" "$agent_type" "$model" "$in" "$out" "$cw" "$cr" "$msgs" "$dur" "$usd" >> "$log"
    ;;
  UserPromptSubmit)
    [ -n "$session" ] && now > "$state/main-$(safe "$session")"
    ;;
  Stop)
    [ -n "$session" ] || exit 0
    f="$state/main-$(safe "$session")"; dur=0
    if [ -f "$f" ]; then start="$(cat "$f")"; dur=$(( $(now) - start )); rm -f "$f"; fi
    tp="$(expand "$(field transcript_path)")"
    set -- $(sum_usage "$tp"); in=$1; out=$2; cw=$3; cr=$4; msgs=$5; model=$6
    [ "$msgs" -gt 0 ] || [ "$dur" -gt 0 ] || exit 0
    usd="$(cost "$in" "$out" "$cw" "$cr" "$model")"
    printf '{"ts":"%s","actor":"delivery-lead","type":"usage","title":"delivery lead turn %s","data":{"session_id":"%s","model":"%s","cumulative":true,"input":%d,"output":%d,"cache_write":%d,"cache_read":%d,"messages":%d,"duration_s":%d,"cost_usd":%s}}\n' \
      "$(ts)" "$(human "$dur")" "$(safe "$session")" "$model" "$in" "$out" "$cw" "$cr" "$msgs" "$dur" "$usd" >> "$log"
    ;;
esac
exit 0
