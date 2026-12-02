---
name: report
description: "Team report — hours worked, agent runs, tokens and estimated cost per teammate and in total, budget burn, utilization, headcount changes, delivery stats, plus highlights and risks."
argument-hint: "[sprint number | all]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/sdlc/playbook.md` sections 4 and 13 (Report), then run `sdlc-report --write` (add `--sprint <N>` if given: $ARGUMENTS), read the generated report, add the narrative summary at the top, and tell the user where it is and the 5 most important numbers. Rebuild the dashboard.
