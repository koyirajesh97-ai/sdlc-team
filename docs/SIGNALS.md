# What the live office can know, and how fresh it is

The office never guesses. Every status it shows comes from a signal below, with the time it was last confirmed. When nothing has been reported for longer than a status's window, the person shows **No current status** with their last known status and its time. A quiet activity feed never turns anyone Idle or Off duty.

## Signals that arrive live

These are written the moment they happen and reach the browser within about a second (Server-Sent Events, no page reload).

| Signal | Comes from | What it drives |
|---|---|---|
| A teammate's agent run starts and finishes | Claude Code hooks `SubagentStart` / `SubagentStop` (`scripts/usage-tracker.sh`) | **Working** while a run is open, **Idle** when it finishes; hours, tokens and cost |
| Tool name, category, phase, and duration | Hooks `PreToolUse` (searches, web pages, hand-offs, questions) and `PostToolUse` (every tool, with its duration) (`scripts/presence-hook.sh`) | The "now doing" line, the search & tool log, and re-confirming Working |
| Claude Code needs you (permission prompt, input, elicitation) | Hook `Notification` | **Waiting on you**, a pop-up alert with sound, the bell count |
| What someone says in a meeting | Explicit `sdlc-log` events. Set `SDLC_CAPTURE_MEETING_EXCERPTS=1` in the Claude Code process to also capture reply excerpts during open meetings. | The live meeting and standup transcripts |
| Claude Code stops on a rate limit / resumes after one | Hook `StopFailure` (`rate_limit`) / `Notification` (`quota_auto_resume_fired`) | **Everyone On break** until the window resets or work resumes |
| You type in Claude Code / the lead finishes a turn | Hooks `UserPromptSubmit` / `Stop` | Clears notification alerts; the lead's Working / Idle |
| A session opens or closes | Hooks `SessionStart` / `SessionEnd` | Lead Off duty after the session ends; runs cut short become No current status ("session ended during work") |
| What only the lead knows: status, presence, meetings, transcripts, questions, assignments, QA tickets, promotions | The delivery lead writes them with `sdlc-log` before and after each hand-off (playbook section 4) | **Blocked**, **Waiting on you** (decisions), **On break** / **Off duty** for ad-hoc reasons, current tasks (several at once), meetings and live transcripts, the sprint and assignment boards |
| Branches and commits | Your local git, read when you open the Code view | Branch selector and recent commits |

## Signals that need a schedule or an explicit update

| Status | How to set it |
|---|---|
| Lunch and other fixed breaks | `docs/sdlc/schedule.json` → `breaks` |
| Outside working hours, non-working days, holidays | `schedule.json` → `hours`, `workdays`, `holidays`, `timezone` |
| Leave for one person | `schedule.json` → `people.<id>.leave: [{from, to, reason}]` |
| A one-off break, sick day, or "back now" | A `presence` event: `{"type":"presence","data":{"agent":"<id>","state":"on_break","reason":"Coffee","until":"<ISO time>"}}` |
| A company holiday, offsite or break for the whole team | `{"type":"presence","data":{"agent":"*","state":"off_duty","reason":"Company holiday","until":"<ISO time>"}}` (`state:"working"` ends it) |
| Meetings | `sdlc-meeting start` / `end` (one meeting per person at a time; a session end closes them) |
| Blocked | A `status` event with `state: "blocked"` |
| Waiting on you for a decision | A `question` event (`state: "open", to: "user"`) or `status` `waiting` |
| Break / day off for usage limits | The status line (Init step 9) writes `docs/sdlc/live/usage.json`; at 95%+ of the 5-hour window the team is On break, at 95%+ of the weekly window it has the day off |

Real work beats the schedule: someone with an open agent run shows Working even during lunch.

## Available only as last-known

| What | Why | How the office shows it |
|---|---|---|
| Everything, while the office server is unreachable | The browser keeps the last data it received | The connection pill turns red and counts down to the next retry; statuses stay visible and are marked **stale**; it reconnects by itself and catches up on missed events |
| A meeting nobody ended | No new line for 30 minutes | Shown as "Ended — no activity for 30 minutes"; its people show No current status (never Idle) until they report again |
| Someone with no signal past their window (working 20 min, idle 90 min, blocked or waiting 4 h; configurable in `schedule.json` → `presence.ttl_minutes`) | Nothing new was reported | **No current status**, plus "Last known: Working, 42m ago" |
| Usage windows | The status line only runs while Claude Code is open, on Pro/Max plans, after the first response | Shown with "resets at"; faded when older than 30 minutes; "not reported" when absent |
| Pull requests | Fetched with the GitHub CLI (`gh pr list`) at most once a minute | "From GitHub, checked 10:42"; without `gh` or a GitHub remote, the merges the team logged |

## GitHub workflows

The repository CI builds the office bundle and verifies the existing presence and deployment guard checks. The office reads repository branches and commits from local Git and pull requests through the GitHub CLI. A new product repo needs its own workflows.

## Local event privacy

Automatic signals omit tool arguments, user prompt text, provider error details, and notification message bodies. Explicit project events and opt-in meeting excerpts can contain project content. Keep office logs private and review existing logs from older versions before retaining or sharing them. The office loads the newest 256 KiB of each activity stream on startup and when a burst exceeds one polling window. Full history remains on disk.

## Tested

`node --test office/server/test/*.test.mjs` covers the presence rules (status changes, quiet periods, schedules, usage windows, session end, alerts, meetings, several tasks). `office/test/live.e2e.cjs` drives a real browser against a real server: status changes in place without a reload, a quiet period ending in No current status with the last known status, an explicit break, a pop-up alert with sound that clears when answered, a usage break and the new-day banner, replay that keeps its position while live events arrive, and a server outage — stale labels, then automatic reconnection that delivers the events written while it was down.
