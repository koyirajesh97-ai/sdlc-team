# SDLC Team — an AI office for Claude Code (v4)

Give it an idea in plain English — or a half-built repo — and a team of AI agents runs the whole product lifecycle by itself: market and competitor research, product vision and requirements, UX design, system architecture, building with pair programming, code and security review, testing, bug fixing, user acceptance testing, documentation, release notes and releases. Idle teammates pick up bench work (regression testing, docs, security scans, backlog refinement). You watch a **live 3D office** in your browser — named teammates with real role titles at their desks, in standups and meetings, at lunch, testing in the lab, and queuing at your door when they need you — with live presence, a search & tool log, standup transcripts, boards, PRs, **hours, tokens, cost and budget per teammate**, and an alert with sound whenever something waits on you.

![The live office: presence on the left, the 3D office in the middle, the live search and tool log on the right](docs/office.png)

## Where you use it

| | Where | What for |
|---|---|---|
| **The team works** | **Claude Code** — the **Code** tab in the Claude desktop app, the terminal (`claude`), or VS Code — opened in your product's folder | Running the agents, writing code, git, tests, the dashboard |
| **You watch** | The live office at `http://localhost:4777/` (started by `/sdlc-team:office`; needs Node.js 18+) | 3D office, presence, search & tool log, transcripts, boards, code & PRs, reports, documents, alerts |
| **You talk** | The same Claude Code session | Ask questions or make suggestions at any time — the delivery lead answers and feeds them to the team |

Claude chat (claude.ai) is where this plugin was designed; the team itself needs Claude Code because it runs code and git on your machine.

## Quick start

1. **Install** (once per machine), in Claude Code:
   ```text
   /plugin marketplace add koyirajesh97-ai/sdlc-team
   /plugin install sdlc-team@sdlc-team-marketplace
   ```
   (Private repo: your machine's git must be signed in to GitHub, e.g. `gh auth login`.)
2. **Make a folder** for the product and open Claude Code in it.
3. **Let it run unattended** — switch Claude Code to auto mode (Shift+Tab until it says auto, or start with `claude --permission-mode auto`) and allow the team's helpers once:
   ```json
   { "permissions": { "allow": ["Bash(sdlc-log:*)", "Bash(sdlc-dashboard:*)", "Bash(sdlc-report:*)", "Bash(sdlc-office:*)", "Bash(sdlc-hire:*)"] } }
   ```
   (in `.claude/settings.json`). The safety hooks still ask you before deploys, risky infrastructure commands and budget overruns.
4. **Start:**
   ```text
   /sdlc-team:idea "An app where neighbours lend each other tools, with reminders and ratings"
   /sdlc-team:office
   ```
   It asks you a few questions once (time zone and hours, budget, where it may deploy, remote repo, whether to show usage limits — all with defaults you can just accept), then works sprint after sprint. The office opens in your browser and keeps itself in sync with the chat.

Existing half-built repo instead? `/sdlc-team:onboard [docs/notes.md] "what you want next"`.

## The team

Everyone is a named person with a role title, a level and one stack they know end to end — e.g. **Asha Rao · Java Developer II**, **Tomas Novak · UI Developer**, **Kenji Sato · Data Engineer**. Core roles are named when the team is set up; developers are hired for the stack the architect picks (`/sdlc-team:staff hire "Java Developer" "Spring Boot backend"`), and promoted at sprint close when they earn it (Junior → I → II → Senior → Lead). Each person's profile (`docs/sdlc/people/<id>.md`) keeps a daily learning log from official release notes and advisories for their stack.

You are the **Owner** — like a board: you set the budget and decide anything about money, accounts, shared or production deploys, legal matters and personal data. Everyone else is AI:

| Squad | Role (default name) | Agent | Does |
|---|---|---|---|
| Leadership | Chief Executive Officer (Elena Varga) | `ceo` | Company goals, weekly business review, approves hiring plans within your budget, settles escalated disagreements, writes your executive summary |
| Leadership | HR Manager (Mia Thompson) | `hr-manager` | Hiring plans, onboarding and offboarding, promotions, working hours, holidays and leave, learning plans, team health |
| Leadership | Delivery Lead (Nora Lindqvist) | your Claude Code session | Plans, runs standups and meetings, delegates, logs, reports |
| Product | Product Owner (Daniel Okafor) | `product-owner` | Vision, PRD, backlog, sprint plans, **product decisions**, acceptance; has sprint N+1 ready before sprint N ends |
| Product | Market Researcher (Leo Park) | `market-researcher` | Competitors, pricing, feature matrix, gaps — with sources |
| Product | Business Analyst (Hannah Weiss) | `requirements-analyst` | Stories, Given/When/Then criteria, as-is inventory of existing code |
| Product | UX Designer (Sofia Reyes) | `ux-designer` | User flows, design system, clickable wireframes; presents at refinement |
| Product | UAT Tester (Ben Adler) | `uat-tester` | Persona journeys through the running app, UAT scripts |
| Engineering | System Architect (Marcus Bell) | `solution-architect` | Architecture, ADRs, the mandatory **technical specification**, a **daily tech review** of designs and the stack's latest versions |
| Engineering | Lead / Java / UI / Full Stack / Backend / Junior Developers, Data Engineer, Data Analyst | persona agents built on `developer` | Features with tests on their own branches, pair sessions, bug fixes |
| Engineering | Senior Developer (Grace Liu) | `code-reviewer` | Reviews every change (including the spec), navigates pair sessions |
| Quality | QA Engineer (Priya Nair) + QA Analyst | `qa-engineer` | Tests per story; scenario catalog; QA tickets of 20–30 scenarios run on the deployed environment with evidence |
| Quality | Security Engineer (Omar Haddad) | `security-reviewer` | Secrets, OWASP, IAM/IaC, dependency scans |
| Release | DevOps Engineer (Lucas Martin) | `devops-engineer` | CI, environments, IaC, the release train, deploys with rollback |
| Release | Technical Writer (Chloe Dubois) | `tech-writer` | Release notes, changelog, user guides, runbooks |

## How it runs by itself (full autonomy)

```
IDEA ─► research ─► vision & PRD ─► UX design ∥ architecture ─► team huddle ─► codebase foundation ─► backlog & sprint 1
   ┌──────────────────────────────── every sprint ────────────────────────────────┐
   │ planning ─► daily standup ─► per story: requirements ─► design ─► build + pair │
   │ ─► code + security review ─► test ─► user testing ─► merge     (bugs loop back)│
   │ bench work for idle teammates · release notes ─► release ─► review ─► retro    │
   └──────────────────────────────────────────────────────────────── repeat ───────┘
```
- Product questions are decided by the **Product Owner**, technical ones by the **Architect**; every decision is logged in `docs/sdlc/decisions.md`.
- **Git:** each developer works on their own `feature/<person>/<story>` branch from `develop`; merges are `--no-ff` and branches are never deleted; after every merge into `develop` or `main` the open feature branches are rebased.
- **Release train:** after every 10 finished stories, or at the day's close, DevOps deploys `develop` to the QA environment; the QA analyst cuts second-inspection tickets of 20–30 scenarios, and QA runs them on the deployed app in a real browser, attaches evidence and updates each story.
- **Technical specification:** mandatory, updated with every technical change; the reviewer blocks changes that skip it. The architect reviews designs and the stack's current versions every morning and turns findings into stories.
- Several tasks at once: a person can hold a story and a bug fix (configurable `wip_limit`).
- **One document per story:** `docs/sdlc/stories/S-###-<slug>.md` is the ticket — story, acceptance criteria, UX, technical design, tasks, build log, reviews, test results, QA inspection, UAT, gates, decisions and history. Each teammate edits only their section; the office shows it as the ticket.
- **Meetings start and end cleanly:** the lead runs them with `sdlc-meeting start|say|present|end`; one person is in one meeting at a time, and every teammate's spoken line streams into the live transcript automatically.
- **Only you decide**: spending money, new accounts or credentials, deploying to shared environments or production, going over budget, destructive actions, legal/compliance and real personal data. Everything else keeps moving.
- Type into Claude Code any time: questions get answered from the team's records; suggestions become backlog changes; "pause" stops after the current step.
- Prefer approving each step? Add `--guided` (or set `level: guided` in `docs/sdlc/PROJECT.md`).

## Watching: the live office

`/sdlc-team:office` starts a small server on your machine (`http://localhost:4777/`, nothing is exposed to the network) and opens it. It updates the moment the team does something — no refresh — and comes back by itself with every new Claude Code session until you run `sdlc-office --stop`.

- **Office** — a 3D scale model of the floor: desk pods, meeting room with a presentation screen, standup circle with the sprint whiteboard, kitchen and lounge, test lab, server room, the CEO's office, HR, and your office. People walk to the standup circle and into meetings and back to their desks when they end, to the kitchen at lunch or on a break, out of the entrance when off duty, and into the queue at your door when they need you. Idle people chat in the lounge for a few minutes, then go back to their desks. Developers who are coding have scrolling code on their screens. Drag to turn the model, scroll to zoom, click anyone.
- **Team** (right side, by department: Leadership, Product, Engineering, Quality, Release) — Working, Idle, Blocked, Waiting on you, On break, Off duty or No current status, with when it was last confirmed and their current tasks. See [docs/SIGNALS.md](docs/SIGNALS.md) for what is live, what comes from the schedule, and what is last-known. **Live log** (same panel) — every search, web page, command, file edit and hand-off as it happens. Click a person for their tickets, history, tools and numbers. Hide the panel when you want the room.
- **Standups** — one a day, with the live transcript. **Meetings** — planning, refinement, reviews, demos, retros, kickoffs, the CEO's and HR's meetings, each with its attendees, transcript, presenter, notes and how it ended.
- **Sprint & backlog** — switch between sprints or see the backlog; click any story for its ticket: requirements and acceptance criteria, design, tasks, test results, QA inspection with evidence, bugs, branch and commits, and its history — in a dialog, without leaving the board.
- **Assignments** — for each person: what they're working on, what is assigned but not started, and what they've finished; every ticket opens the same dialog. QA tickets with their results and environments.
- **Alerts** — anything waiting on you pops up with a sound (and a desktop notification if you allow it in the settings menu), and clears when you answer in Claude Code.
- **Breaks and holidays for everyone** — at 95% of the 5-hour window the team takes a break; when the limit is reached (or Claude Code stops on a rate limit) everyone is on a break until it resets; the weekly window means a day off; a company holiday is one event for the whole team. Each shows what's done so far, and "Back to work" when it's over.
- **Code** (recent commits per branch, open and closed pull requests), **Reports**, and **Documents** grouped by purpose — product, architecture, company, people, quality, releases, meetings — with readable titles and an outline.
- **Replay** the day at 10–900× without stopping the live feed.

No Node.js? `/sdlc-team:dashboard` still builds the static `docs/sdlc/dashboard.html`.

**How the numbers are measured:** hooks record every agent run's real start/stop time and the token counts from its transcript, plus the delivery lead's turns. Cost is an **API-equivalent estimate** using Anthropic's published per-token prices (editable in `docs/sdlc/budget.json`); on a Claude Pro/Max subscription you aren't billed per token — your plan's usage limits are what apply. "Hours" are agent working time; parallel agents overlap.

**Reports:** `/sdlc-team:report` writes `docs/sdlc/reports/<date>-team-report.md` (per-teammate hours, runs, tokens, cost, commits, reviews, bugs; delivery stats; headcount; budget; plus highlights, risks and a forecast).

**Budget:** `/sdlc-team:budget set 50` — the team warns at 80% and Claude Code asks you before starting any new agent once the limit is reached.

**Staffing:** `/sdlc-team:staff list | hire "Data Engineer" "export pipeline" | promote asha-rao "Java Developer II" "3 stories, zero rework" | offboard leo-park "research done"`.

## All commands

| Start & run | Ceremonies & phases | Watch & manage |
|---|---|---|
| `/sdlc-team:idea "<idea>"` | `/sdlc-team:standup` | `/sdlc-team:office` |
| `/sdlc-team:onboard` | `/sdlc-team:sprint plan\|start\|review\|close` | `/sdlc-team:dashboard` |
| `/sdlc-team:autopilot start\|status\|stop` | `/sdlc-team:requirements` · `design` · `build` · `pair` · `review` · `test` · `uat` | `/sdlc-team:status` |
| `/sdlc-team:sdlc <one feature>` | `/sdlc-team:bugs list\|triage\|fix` | `/sdlc-team:report` |
| `/sdlc-team:init` | `/sdlc-team:release train\|<version>` · `deploy` | `/sdlc-team:budget` |
| | `/sdlc-team:discuss "<question>"` · `retro` | `/sdlc-team:staff` |

## Pushing the product to GitHub

In `docs/sdlc/PROJECT.md` → `## Autonomy`: `auto_push: none | feature-branches | all`. With `feature-branches` the team pushes branches and opens PRs automatically; with `all` it also pushes `main` after each accepted story (the deploy guard still asks for `main` unless you `export SDLC_GUARD_ALLOW_MAIN_PUSH=1`). Force pushes always ask.

## Safety

- **Deploy guard** (hook): asks before `terraform apply/destroy`, `kubectl apply/delete`, `helm upgrade`, mutating `aws` calls, `aws s3 rm`, `ansible-playbook` without `--check`, `docker push`, `gh workflow run` of deploy/release workflows, publishing packages, force or protected-branch pushes (`--force-with-lease` to a `feature/*` branch is allowed for rebases), `git reset --hard`, `DROP/TRUNCATE`, DB migrations. `SDLC_GUARD_DISABLE=1` turns it off for a session; `SDLC_GUARD_EXTRA` adds patterns.
- **Unattended release train:** only if you `export SDLC_GUARD_AUTO_ENVS='dev|qa'` (and list them in `auto_deploy_envs`): deploy commands that name only those environments run without a prompt; anything naming prod/main, or destroying or deleting, still asks.
- **Budget guard** (hook): asks before new agents once `usd_limit` is reached.
- **Production** and shared environments are always your decision, one environment at a time.
- No secrets or real personal data in docs, logs or commits; testing is local unless you approve otherwise.

## What lands in your product's repo

```
docs/sdlc/  PROJECT.md · team.md · people/ · schedule.json · budget.json · decisions.md · activity.jsonl
            live/ (git-ignored: usage, tool log, office server) · dashboard.html (git-ignored)
            discovery/ · prd.md · design/ (wireframes) · architecture/ (technical-specification.md, ADRs, tech reviews) · backlog.md
            qa/ (scenarios.md, QA-### tickets, evidence/)
            sprints/ · standups/ · meetings/ · bugs/ · bench/ · releases/ · reports/
            <story>/ STATUS · requirements · design · build log · pairing · reviews · tests · UAT · summary
.claude/agents/   the people hired for this project (persona agents)
```

## Cost & speed

A story typically takes 8–14 agent runs; a sprint of 5 stories with bench work can be 60+. Set a budget, use `--no-pair`/`--no-uat` for small things, and change models per agent in `plugins/sdlc-team/agents/*.md` (`model: sonnet | opus | haiku | inherit`).

## Customize

- `docs/sdlc/PROJECT.md` (per product): autonomy, auto_push, deploy targets, `auto_deploy_envs`, integration branch, sprint capacity, `wip_limit`, bench parallelism, team rules.
- `docs/sdlc/schedule.json`: time zone, working hours, lunch, holidays, leave.
- `docs/sdlc/people/<id>.md`: rename anyone or change their title and stack (`sdlc-hire --refresh` rebuilds their agent).
- `plugins/sdlc-team/skills/sdlc/playbook.md`: the whole operating model.
- `plugins/sdlc-team/agents/*.md`: each teammate's job description, tools and model.
- Validate after edits: `claude plugin validate ./plugins/sdlc-team`
- Tests: `node --test plugins/sdlc-team/office/server/test/*.test.mjs` (presence rules), `node plugins/sdlc-team/office/test/live.e2e.cjs` (live office in a real browser; needs Playwright), `bash plugins/sdlc-team/tests/run-guard-tests.sh plugins/sdlc-team/scripts/deploy-guard.sh plugins/sdlc-team/tests/guard-cases.txt` (deploy guard).
- Change the office UI: `cd plugins/sdlc-team/office/web && npm install && npm run dev` (proxies to a running `sdlc-office`), then `npm run build` to update `web/dist`.

`examples/sample-dashboard.html` shows the static dashboard with a simulated day of work. The live office's own code is in `plugins/sdlc-team/office/` (`server/` has no dependencies; `web/` is React + three.js, prebuilt into `web/dist`).

Requires Claude Code, git and `bash` (Git Bash on Windows); Node.js 18+ for the live office. `python3` or `jq` optional; the GitHub CLI (`gh`) for pull requests in the office.

## 5.0 development branch

The development branch adds a local product-intake workflow with one persisted queue for the standalone web app, Claude Code, and Codex. The existing Claude workflows and 3D office remain available.

- [Standalone setup and API](platform/README.md)
- [Claude Code shared intake](plugins/sdlc-team/README.md#shared-product-intake)
- [Codex plugin installation](plugins/sdlc-team-codex/README.md)
- [Implementation progress](docs/implementation/PROGRESS.md)
- [Verification results](docs/implementation/TEST_REPORT.md)
