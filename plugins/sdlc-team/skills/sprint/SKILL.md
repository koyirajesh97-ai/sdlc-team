---
name: sprint
description: "Plan, start, review or close a sprint — PO planning, standups, each committed story end to end, bench work, release, sprint review, retro."
argument-hint: "plan | start [--autopilot] [--no-pair] [--no-uat] [--story S-###] | review | close"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 8–11, then run the **Sprint procedure** for: $ARGUMENTS
No sub-command: `plan` if no sprint is planned, else `start` (continue — read the sprint plan and every open story document first). No backlog yet → suggest `/sdlc-team:idea` or `/sdlc-team:onboard`.
