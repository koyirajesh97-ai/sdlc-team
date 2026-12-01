---
name: staff
description: "Team roster — list teammates, hire a specialist (creates its job description as a project agent), or offboard a role, with the reason logged for the dashboard's headcount view."
argument-hint: "list | hire <role> \"<why>\" | offboard <role> \"<why>\" | rehire <role>"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 9 (Roster), then run: $ARGUMENTS (default `list`).
`list` shows team.md plus each role's runs, hours and tokens from `sdlc-report`. Rebuild the dashboard after any change.
