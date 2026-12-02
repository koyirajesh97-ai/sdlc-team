---
name: budget
description: "Show or set the team budget — spend so far per teammate (API-equivalent estimate from real token counts), limit, warning level and model prices in docs/sdlc/budget.json."
argument-hint: "[show | set <usd> | warn <0-1> | prices]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 4 and 9 (Budget), then: $ARGUMENTS (default `show`).
`show`: run `sdlc-report` and summarise spend vs limit, burn per sprint, forecast to finish the roadmap. `set`/`warn`: edit `docs/sdlc/budget.json` (create it with default prices if missing), log a `decision` event (by: user). `prices`: show the price table and say it's an API-equivalent estimate; on a Claude subscription the plan's usage limits are what actually apply.
