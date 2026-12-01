---
name: dashboard
description: "Build the live dashboard (docs/sdlc/dashboard.html): animated office, overview, board, standups, pairing, reviews, tests, bugs, UAT, releases, analytics (hours, tokens, cost, budget, headcount), activity and documents — works offline."
argument-hint: "[--open]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Run `sdlc-dashboard $ARGUMENTS` (fallback: `bash "${CLAUDE_PLUGIN_ROOT}/bin/sdlc-dashboard" $ARGUMENTS`) from the repo root and report the path and counts it prints. Without `--open`, tell the user how to open it. No `docs/sdlc/` yet → suggest `/sdlc-team:idea` or `/sdlc-team:onboard`.
