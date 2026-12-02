---
name: build
description: "Story phase 3 — implement the approved design task by task: pair programming (developer drives, reviewer navigates) for tasks marked Pair?, solo build for the rest."
argument-hint: "[story ID or slug] [T2-T4] [--no-pair]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 8 (Pair programming), 9 (Bench work), 10 (Phase 3) and 13, then run **Phase 3 only** for: $ARGUMENTS
Next: `/sdlc-team:review <slug>`.
