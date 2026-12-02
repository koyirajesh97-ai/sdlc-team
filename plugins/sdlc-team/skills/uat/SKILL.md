---
name: uat
description: "Story phase 6 — the UAT tester walks real user journeys as personas, checks usability and accessibility and writes a UAT script for humans; the PO recommends acceptance; then the story is merged."
argument-hint: "[story ID or slug] [TARGET_ENV=<env>]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 10 (Phase 6), 3 (Integration) and 13, then run **Phase 6 only**, including G5 and Integration, for: $ARGUMENTS
