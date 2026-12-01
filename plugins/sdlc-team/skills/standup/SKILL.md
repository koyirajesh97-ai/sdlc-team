---
name: standup
description: "Daily standup — yesterday / today / blockers for every active teammate, compiled from the team's real activity, bugs and git history; everyone gathers in the office."
argument-hint: "[sprint number]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 8 (Standup), then run the **Standup** now ($ARGUMENTS). Compile it from evidence; don't delegate. End with "Waiting on you:" and the items (or "nothing").
