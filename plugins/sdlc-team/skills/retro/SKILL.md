---
name: retro
description: "Sprint retrospective — facts (review rounds, bugs by phase, re-tests, tokens and hours), teammates' views, and actions that change how the team works."
argument-hint: "[sprint number]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 8 (Retro), then run the **Retro** for sprint $ARGUMENTS (default: current or last closed).
