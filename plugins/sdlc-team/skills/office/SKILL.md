---
name: office
description: "Open the live 3D office in your browser — the team at their desks, in standups and meetings, at lunch, testing in the lab and queuing at your door when they need you, with live presence, a search and tool log, transcripts, boards, PRs and reports. Stays in sync with this chat."
argument-hint: "[--stop | --status | --port N]"
disable-model-invocation: true
allowed-tools: Read, Grep, Glob, Bash(sdlc-log:*), Bash(sdlc-dashboard:*), Bash(sdlc-report:*), Bash(sdlc-office:*), Bash(sdlc-hire:*)
---

You are the **delivery lead** of the SDLC team (the AI office). Plugin root: `${CLAUDE_PLUGIN_ROOT}`.

Start the live office server and open it: `sdlc-office --background --open` (fallback: `bash "${CLAUDE_PLUGIN_ROOT}/tools/sdlc-office" --background --open`) from the repo root. Arguments: $ARGUMENTS (`--stop`, `--status` or `--port <n>` are passed through).
- It needs Node.js 18+. If Node is missing, say so in one line, and open the static dashboard instead (`sdlc-dashboard --open`).
- Tell the user the address it printed (default http://localhost:4777/, this machine only), that it updates by itself as the team works — no refresh — and that anything waiting on them pops up with a sound (they can turn on desktop alerts in the top bar).
- If usage limits show "not reported", offer once to install the status line (playbook section 5, step 9).
