---
name: dashboard
description: "Build the static, offline dashboard (docs/sdlc/dashboard.html) — a snapshot for sharing or for machines without Node.js. For the live office use /sdlc-team:office."
argument-hint: "[--open]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Run `sdlc-dashboard $ARGUMENTS` (fallback: `bash "${CLAUDE_PLUGIN_ROOT}/tools/sdlc-dashboard" $ARGUMENTS`) from the repo root and report the path and counts it prints. Without `--open`, tell the user how to open it. Mention that `/sdlc-team:office` is the live version. No `docs/sdlc/` yet → suggest `/sdlc-team:idea` or `/sdlc-team:onboard`.
