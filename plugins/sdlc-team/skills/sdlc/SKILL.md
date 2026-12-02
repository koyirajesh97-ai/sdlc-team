---
name: sdlc
description: "Run the team end to end on one feature or story — requirements, design, build with pairing, code + security review, test, user acceptance, release notes, deploy, wrap-up."
argument-hint: "<feature request, ticket or story ID> [--autopilot] [--no-pair] [--no-uat]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read the playbook at `${CLAUDE_SKILL_DIR}/playbook.md` (sections 1–4, 10 and 13) before anything else, then run the **Story pipeline** (phases 0 → 8) for:

> $ARGUMENTS

- Missing `docs/sdlc/PROJECT.md` → Init (section 5) first. `--autopilot` → autonomy `full` for this story.
- Backlog story ID (`S-###`) → that story; otherwise a new request.
- Short update after each phase; log events and rebuild the dashboard after every phase. Never skip G6.
