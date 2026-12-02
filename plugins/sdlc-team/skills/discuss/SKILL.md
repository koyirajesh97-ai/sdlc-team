---
name: discuss
description: "Team huddle — every relevant teammate gives a view on a question in parallel; you get a recommendation, and the decision is made by the PO/architect (full) or you (guided)."
argument-hint: "\"question or proposal\" [--story S-###] [--with architect,security,…]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 1–4 and 8 (Team huddle), then run a **huddle** on:

> $ARGUMENTS

Short participant names are fine: po, researcher, analyst, designer, architect, developer, reviewer, security, qa, uat, devops, writer. No question → ask what to discuss.
