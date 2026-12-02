#!/usr/bin/env bash
# sdlc-team presence hook — turns Claude Code hook events into live signals for the office.
#
# Events handled (only in projects with a docs/sdlc/ folder):
#   SessionStart / SessionEnd   -> {"type":"session"} in activity.jsonl (office opens / closes)
#   Notification                -> {"type":"notification"} (permission / input needed = waiting on you)
#   UserPromptSubmit            -> {"type":"user_message"} (you replied in Claude Code; first 200 chars)
#   Stop                        -> {"type":"turn","data":{"state":"end"}} (delivery lead finished a turn)
#   Stop / SubagentStop during an open meeting -> {"type":"transcript"} with what was said (a "Says:" line,
#                                  else the first sentence of the reply), so meeting transcripts stream live
#   StopFailure (rate_limit)    -> {"type":"limit","data":{"state":"reached"}} (the whole team pauses)
#   PreToolUse  (search/fetch/agent) -> live/tools.jsonl {"phase":"start"} (what someone is doing right now)
#   PostToolUse (every tool)    -> live/tools.jsonl {"phase":"end", duration_ms} (tool and search log)
#
# Each line carries the teammate (agent_type for subagents, else delivery-lead) so the dashboard
# can confirm who is active. Commands are shortened and obvious secrets are masked.
# Never prints to stdout and always exits 0.

exec 1>/dev/null 2>/dev/null
proj="${CLAUDE_PROJECT_DIR:-$(pwd)}"
sdlc="$proj/docs/sdlc"
[ -d "$sdlc" ] || exit 0
mkdir -p "$sdlc/live" || exit 0
input="$(cat | tr -d '\r')"
flat="$(printf '%s' "$input" | tr '\n' ' ')"

field() { printf '%s' "$flat" | sed -nE "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"(([^\"\\\\]|\\\\.)*)\".*/\1/p" | head -n 1; }
num() { printf '%s' "$flat" | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p" | head -n 1; }
clean() { # make a value safe to embed in JSON and short: no backslashes/quotes/control chars, secrets masked
  printf '%s' "$1" | sed -e 's/\\\\/\//g' -e "s/\\\\\"/'/g" -e 's/\\[nrt]/ /g' | tr '\\' '/' | tr -d '"\000-\037' \
    | sed -E 's/([Pp][Aa][Ss][Ss][Ww][Oo]?[Rr][Dd]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Tt][Oo][Kk][Ee][Nn]|[Aa][Pp][Ii][_-]?[Kk][Ee][Yy]|[Aa][Uu][Tt][Hh][Oo][Rr][Ii][Zz][Aa][Tt][Ii][Oo][Nn]|[Bb][Ee][Aa][Rr][Ee][Rr])([=: ]+)[^ &;|]+/\1\2***/g; s/AKIA[0-9A-Z]{16}/AKIA***/g; s/[A-Za-z0-9+\/_=-]{40,}/***/g' \
    | cut -c1-"${2:-160}"
}
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# The meeting that is open right now: the latest meeting event in the log, unless it is an end.
open_meeting() {
  local line
  line="$(tail -n 800 "$log" 2>/dev/null | grep '"type":"meeting"' | tail -n 1)"
  [ -n "$line" ] || return 1
  printf '%s' "$line" | grep -q '"state":"end"' && return 1
  mid="$(printf '%s' "$line" | sed -nE 's/.*"data":\{.*"id":"([^"]*)".*/\1/p' | head -n 1)"
  return 0
}
# What someone said: a line starting with "Says:" if there is one, else the first plain sentence(s).
said() {
  printf '%s' "$1" | awk '{ gsub(/\\n/, "\n"); print }' | sed -E 's/^[[:space:]]*[*_]*[Ss]ays[*_]*:[*_]*[[:space:]]*/SAYS:/' > "$tmp_said"
  local line
  line="$(grep -m 1 '^SAYS:' "$tmp_said" | sed 's/^SAYS://')"
  if [ -z "$line" ]; then
    line="$(grep -v -E '^[[:space:]]*($|#|```|\||---|>|\{|[-*][[:space:]]|[0-9]+\.|(Status|Artifacts|Events|Handoff|Next|Open questions|Decisions)[^a-z])' "$tmp_said" | head -n 1)"
    line="$(printf '%s' "$line" | sed -E 's/^(([^.!?]*[.!?]){1,2}).*/\1/')"
  fi
  printf '%s' "$line" | sed -E 's/\*\*|__|`//g'
}
emit() { printf '%s\n' "$2" >> "$1"; }

event="$(field hook_event_name)"
agent_type="$(field agent_type)"; agent_id="$(field agent_id)"
actor="${agent_type##*:}"; [ -z "$actor" ] && actor="delivery-lead"
log="$sdlc/activity.jsonl"; tools="$sdlc/live/tools.jsonl"

case "$event" in
  SessionStart)
    src="$(clean "$(field source)" 20)"
    emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"delivery-lead\",\"type\":\"session\",\"title\":\"Claude Code session ${src:-started}\",\"data\":{\"state\":\"start\",\"source\":\"$src\"}}"
    # restart the live office if the user started it in the background before (sdlc-office --stop turns this off)
    if [ -f "$sdlc/live/office.autostart" ] && [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && command -v node >/dev/null 2>&1; then
      pidf="$sdlc/live/office.pid"
      if ! { [ -f "$pidf" ] && kill -0 "$(cat "$pidf" 2>/dev/null)" 2>/dev/null; }; then
        ( cd "$proj" && nohup bash "$CLAUDE_PLUGIN_ROOT/tools/sdlc-office" --background --port "$(tr -dc 0-9 < "$sdlc/live/office.autostart")" >/dev/null 2>&1 & ) >/dev/null 2>&1
      fi
    fi
    ;;
  SessionEnd)
    why="$(clean "$(field reason)" 30)"
    emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"delivery-lead\",\"type\":\"session\",\"title\":\"Claude Code session ended (${why:-other})\",\"data\":{\"state\":\"end\",\"reason\":\"$why\"}}"
    ;;
  Notification)
    kind="$(clean "$(field notification_type)" 40)"; msg="$(clean "$(field message)" 200)"
    emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"$actor\",\"type\":\"notification\",\"title\":\"${msg:-Claude Code needs your attention}\",\"data\":{\"kind\":\"$kind\"}}"
    ;;
  UserPromptSubmit)
    p="$(clean "$(field prompt)" 200)"
    emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"user\",\"type\":\"user_message\",\"title\":\"${p:-You sent a message}\",\"data\":{}}"
    ;;
  Stop|SubagentStop)
    if open_meeting; then
      tmp_said="$(mktemp 2>/dev/null || echo "$sdlc/live/.said")"
      text="$(clean "$(said "$(field last_assistant_message)")" 280)"
      rm -f "$tmp_said"
      who="$actor"; [ "$event" = "Stop" ] && who="delivery-lead"
      [ -n "$text" ] && emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"$who\",\"type\":\"transcript\",\"data\":{\"meeting\":\"$(clean "$mid" 80)\",\"speaker\":\"$who\",\"agent_id\":\"$(clean "$agent_id" 60)\",\"text\":\"$text\",\"auto\":true}}"
    fi
    [ "$event" = "Stop" ] && emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"delivery-lead\",\"type\":\"turn\",\"title\":\"Delivery lead finished a turn\",\"data\":{\"state\":\"end\"}}"
    ;;
  StopFailure)
    if [ "$(field error)" = "rate_limit" ]; then
      emit "$log" "{\"ts\":\"$(ts)\",\"actor\":\"delivery-lead\",\"type\":\"limit\",\"title\":\"Usage limit reached — the team is on a break\",\"data\":{\"state\":\"reached\",\"kind\":\"rate_limit\",\"details\":\"$(clean "$(field error_details)" 120)\"}}"
    fi
    ;;
  PreToolUse|PostToolUse)
    tool="$(clean "$(field tool_name)" 60)"
    case "$tool" in
      WebSearch) kind=search; target="$(clean "$(field query)" 200)" ;;
      WebFetch) kind=fetch; target="$(clean "$(field url)" 200)" ;;
      Bash) kind=shell; target="$(clean "$(field command)" 140)" ;;
      Read|Write|Edit|MultiEdit|NotebookEdit) kind=file; target="$(clean "$(field file_path)" 160)"; target="${target#"$proj"/}" ;;
      Grep|Glob) kind=search-code; target="$(clean "$(field pattern)" 120)" ;;
      Agent|Task) kind=delegate; target="$(clean "$(field subagent_type)" 60): $(clean "$(field description)" 100)" ;;
      AskUserQuestion) kind=question; target="$(clean "$(field question)" 160)" ;;
      *) kind=other; target="$(clean "$(field description)" 120)" ;;
    esac
    if [ "$event" = "PreToolUse" ]; then
      case "$tool" in WebSearch|WebFetch|Agent|Task|AskUserQuestion) ;; *) exit 0 ;; esac
      emit "$tools" "{\"ts\":\"$(ts)\",\"actor\":\"$actor\",\"agent_id\":\"$(clean "$agent_id" 60)\",\"phase\":\"start\",\"tool\":\"$tool\",\"kind\":\"$kind\",\"target\":\"$target\",\"id\":\"$(clean "$(field tool_use_id)" 60)\"}"
    else
      dur="$(num duration_ms)"
      emit "$tools" "{\"ts\":\"$(ts)\",\"actor\":\"$actor\",\"agent_id\":\"$(clean "$agent_id" 60)\",\"phase\":\"end\",\"tool\":\"$tool\",\"kind\":\"$kind\",\"target\":\"$target\",\"id\":\"$(clean "$(field tool_use_id)" 60)\",\"duration_ms\":${dur:-0}}"
    fi
    ;;
esac
exit 0
