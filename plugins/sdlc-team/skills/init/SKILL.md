---
name: init
description: "Set up the SDLC team in this repo — project profile, named teammates, integration branch, schedule, budget, activity log, usage-limit status line and the live office."
argument-hint: "[notes about environments, deploy process, budget or compliance]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–5 and 14, then run **Init** for this repository. User notes (may be empty): $ARGUMENTS
Ask everything you need in one batch with recommended defaults (time zone and working hours, budget, where it may deploy, status line yes/no). If `docs/sdlc/PROJECT.md` exists, show it, ask what to update and edit it in place.
