---
name: review
description: "Story phase 4 — code and security reviews in parallel; findings loop through the developer until the review gate passes."
argument-hint: "[story ID or slug]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 10 (Phase 4) and 13, then run **Phase 4 only** for: $ARGUMENTS
No commits ahead of the base branch → say so and stop. Next: `/sdlc-team:test <slug>`.
