#!/usr/bin/env bash
# sdlc-team session environment — SessionStart hook.
# 1. Puts the team's helpers (tools/: sdlc-log, sdlc-meeting, sdlc-office, sdlc-hire, sdlc-report,
#    sdlc-dashboard, sdlc-statusline) on PATH for the session's Bash commands (via CLAUDE_ENV_FILE).
# 2. In a repo where the team works (docs/sdlc/PROJECT.md), names any core role that has no profile yet
#    (sdlc-hire --core only creates missing profiles) and reminds the delivery lead of the office's
#    conventions — what this prints becomes context for the session.
dir="${CLAUDE_PLUGIN_ROOT:-}/tools"
if [ -n "${CLAUDE_ENV_FILE:-}" ] && [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] && [ -d "$dir" ]; then
  esc="$(printf '%s' "$dir" | sed 's/[\\"$`]/\\&/g')"
  grep -qF "$esc" "$CLAUDE_ENV_FILE" 2>/dev/null || printf 'export PATH="$PATH:%s"\n' "$esc" >> "$CLAUDE_ENV_FILE" 2>/dev/null
fi

proj="${CLAUDE_PROJECT_DIR:-$(pwd)}"
[ -f "$proj/docs/sdlc/PROJECT.md" ] || exit 0
[ -d "$dir" ] && ( cd "$proj" && bash "$dir/sdlc-hire" --core ) >/dev/null 2>&1

cat <<'EOF'
SDLC team (AI office) is set up in this repository. Office conventions for the delivery lead:
- Meetings: `sdlc-meeting start <kind> --title "…" --with <ids>`, delegate with a `MEETING: <title>` line (agents open with "Says: …", which streams into the live transcript), `sdlc-meeting say <id> "…"` for anything else, and always `sdlc-meeting end --notes …` before moving on. Standups are `start standup`.
- One story document per story: docs/sdlc/stories/<slug>.md (template in the plugin's templates/story.md); every teammate edits only their section.
- Staffing goes through hr-manager (plan, onboard, promote, leave) with the ceo's approval; people are named (docs/sdlc/people/).
- Before and after every delegation: a `status` event (working / done / blocked / waiting). Live office: `sdlc-office --status`.
EOF
exit 0
