---
name: deploy
description: "Deploy only — DevOps plans, then deploys an already-prepared release one environment at a time with your explicit approval, verifies, and rolls back if needed."
argument-hint: "[version or story] [--plan-only]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 10 (Phase 7, from the DevOps steps), then deploy: $ARGUMENTS
No release notes for this version yet → suggest `/sdlc-team:release`. Same approval rules as release.
