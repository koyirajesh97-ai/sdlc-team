---
name: staff
description: "Team roster — list the named teammates with their titles and numbers, hire a person for a stack (e.g. a Java Developer), promote someone, or offboard them, with the reason logged."
argument-hint: 'list | hire <title> "<why>" | promote <id> <title> "<why>" | offboard <id> "<why>" | rehire <id>'
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 9, then run: $ARGUMENTS (default `list`).
- `list`: `sdlc-hire --list` plus each person's runs, hours and tokens from `sdlc-report`.
- `hire <title> "<why>"`: choose a realistic full name and the stack from the architecture, then `sdlc-hire <id> --name … --title … --base … --stack … --reason …`.
- `promote <id> <new title> "<why>"`: `sdlc-hire --promote …` with the evidence.
- `offboard <id> "<why>"` / `rehire <id>`.
