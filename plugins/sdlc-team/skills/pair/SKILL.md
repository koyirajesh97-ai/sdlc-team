---
name: pair
description: "Pair-programming session on one task — developer drives in small steps (tests first), code reviewer navigates on the uncommitted diff, until it's ready to commit."
argument-hint: "<story ID or slug> <task, e.g. T2>"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 8 (Pair programming), then run a **pair session** for: $ARGUMENTS
No task given → list the story's tasks from 02-design.md and ask (guided) or take the next unfinished one (full).
