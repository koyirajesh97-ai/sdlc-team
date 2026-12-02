---
name: test
description: "Story phase 5 — QA verifies every acceptance criterion with automated tests plus negative and regression checks, files bugs and re-tests fixes."
argument-hint: "[story ID or slug] [TARGET_ENV=<env>]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 10 (Phase 5) and 13, then run **Phase 5 only** for: $ARGUMENTS
Local testing unless the user approved `TARGET_ENV`. Next: `/sdlc-team:uat <slug>`.
