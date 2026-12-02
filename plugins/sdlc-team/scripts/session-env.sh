#!/usr/bin/env bash
# sdlc-team session environment — SessionStart hook.
# Puts the team's helpers (tools/: sdlc-log, sdlc-office, sdlc-hire, sdlc-report, sdlc-dashboard,
# sdlc-statusline) on PATH for the session's Bash commands, so skills can call them by name.
# Claude Code runs CLAUDE_ENV_FILE before each Bash command. Nothing else is changed.
exec 1>/dev/null 2>/dev/null
[ -n "${CLAUDE_ENV_FILE:-}" ] && [ -n "${CLAUDE_PLUGIN_ROOT:-}" ] || exit 0
dir="${CLAUDE_PLUGIN_ROOT}/tools"
[ -d "$dir" ] || exit 0
esc="$(printf '%s' "$dir" | sed 's/[\\"$`]/\\&/g')"
grep -qF "$esc" "$CLAUDE_ENV_FILE" 2>/dev/null || printf 'export PATH="$PATH:%s"\n' "$esc" >> "$CLAUDE_ENV_FILE"
exit 0
