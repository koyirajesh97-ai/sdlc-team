---
name: design
description: "Story phase 2 — the architect designs the story (and the UX designer specs its UI) with options, recommendation, security, tests, rollback and tasks marked for pairing."
argument-hint: "[story ID or slug]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 10 (Phase 2) and 13, then run **Phase 2 only**, including G2, for: $ARGUMENTS
Next: `/sdlc-team:build <slug>`.
