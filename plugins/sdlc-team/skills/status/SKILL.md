---
name: status
description: "Where the team is — sprint goal and progress, every story's phase and next step, open bugs, decisions waiting on you, budget used."
argument-hint: "[story ID or slug]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` section 13 (Status) and run it for: $ARGUMENTS
No `docs/sdlc/` → suggest `/sdlc-team:idea` (new product) or `/sdlc-team:onboard` (existing repo). Change nothing except rebuilding the dashboard.
