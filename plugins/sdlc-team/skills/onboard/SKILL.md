---
name: onboard
description: "Take over an existing, half-built repo — six agents review the codebase in parallel (product, features done/partial/missing, architecture & tech debt, tests, security, CI/CD), then the team builds a prioritised backlog, plans sprint 1 and (in full autonomy) keeps going on autopilot."
argument-hint: "[path to product docs or notes] [what you want next] [--guided]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–5, 7, 9 and 12, then run **Onboarding** (O0 → O4) for this repository.

User input: $ARGUMENTS — paths are product docs every agent should read; the rest are goals. Autonomy is `full` unless `--guided`. Tell the user what's starting and to open the dashboard (`sdlc-dashboard --open`). After O4: autopilot (full) or offer `/sdlc-team:sprint start` (guided).
