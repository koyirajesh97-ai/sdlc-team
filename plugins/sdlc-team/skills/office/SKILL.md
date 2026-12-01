---
name: office
description: "Open the animated office — watch the AI teammates at their desks, gathering for standups and meetings, pairing, testing in the lab and waiting at your door when they need you; replay the day."
argument-hint: ""
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Run `sdlc-dashboard --open` (fallback: `bash "${CLAUDE_PLUGIN_ROOT}/bin/sdlc-dashboard" --open`) from the repo root. Tell the user: the **Office** tab is first; use **Replay** to watch the day's activity, and that the page refreshes itself every 30 s while the team works. If the browser didn't open, give them the file path.
