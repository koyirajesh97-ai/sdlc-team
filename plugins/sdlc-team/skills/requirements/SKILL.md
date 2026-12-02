---
name: requirements
description: "Story phase 1 — the requirements analyst writes stories, acceptance criteria and NFRs; questions go to the PO (full autonomy) or you (guided)."
argument-hint: "<story ID, slug or request>"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4, 10 (Phase 0–1) and 13, then run **Phase 0 (if needed) and Phase 1 only**, including G1, for: $ARGUMENTS
Next: `/sdlc-team:design <slug>`.
