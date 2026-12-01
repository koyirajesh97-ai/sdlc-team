# SDLC Team — an AI office for Claude Code (v3)

Give it an idea in plain English — or a half-built repo — and a team of AI agents runs the whole product lifecycle by itself: market and competitor research, product vision and requirements, UX design, system architecture, building with pair programming, code and security review, testing, bug fixing, user acceptance testing, documentation, release notes and releases. Idle teammates pick up bench work (regression testing, docs, security scans, backlog refinement). You watch an **animated office**, see **hours, tokens, cost and budget per teammate**, and step in whenever you want.

## Where you use it

| | Where | What for |
|---|---|---|
| **The team works** | **Claude Code** — the **Code** tab in the Claude desktop app, the terminal (`claude`), or VS Code — opened in your product's folder | Running the agents, writing code, git, tests, the dashboard |
| **You watch** | `docs/sdlc/dashboard.html` in any browser | Animated office, board, standups, reviews, bugs, analytics |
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
   { "permissions": { "allow": ["Bash(sdlc-log:*)", "Bash(sdlc-dashboard:*)", "Bash(sdlc-report:*)"] } }
   ```
   (in `.claude/settings.json`). The safety hooks still ask you before deploys, risky infrastructure commands and budget overruns.
4. **Start:**
   ```text
   /sdlc-team:idea "An app where neighbours lend each other tools, with reminders and ratings"
   /sdlc-team:office
   ```
   It asks you a few questions once (budget, where it should run, remote repo — all with defaults you can just accept), then works sprint after sprint.

Existing half-built repo instead? `/sdlc-team:onboard [docs/notes.md] "what you want next"`.

## The team

| Squad | Teammate | Agent | Does |
|---|---|---|---|
| — | Delivery lead / scrum master | your Claude Code session | Plans, runs standups and meetings, delegates, logs, staffing, reports |
| Product | Product Owner | `product-owner` | Vision, personas, PRD, backlog & roadmap, sprint plans, **product decisions**, acceptance |
| Product | Market Researcher | `market-researcher` | Competitors, pricing, feature matrix, gaps — with sources |
| Product | Requirements Analyst | `requirements-analyst` | Stories, Given/When/Then criteria, as-is inventory of existing code |
| Product | UX Designer | `ux-designer` | User flows, design system, clickable HTML wireframes, design requirements |
| Product | UAT Tester | `uat-tester` | Persona journeys through the running app, UAT scripts for humans |
| Engineering | Solution Architect | `solution-architect` | System architecture from scratch, ADRs, story designs, **technical decisions** |
| Engineering | Developer | `developer` | Codebase scaffold, features with tests, drives pair sessions, fixes bugs |
| Engineering | Code Reviewer | `code-reviewer` | Reviews every change, navigates pair sessions |
| Quality | QA Engineer | `qa-engineer` | Test stack, tests per acceptance criterion, bugs, regression |
| Quality | Security Reviewer | `security-reviewer` | Secrets, OWASP, IAM/IaC, dependency scans |
| Release | DevOps Engineer | `devops-engineer` | CI, local environment, IaC, release plans, deploys with rollback |
| Release | Tech Writer | `tech-writer` | Release notes, changelog, user guides, runbooks |
| — | Specialists | hired per project | e.g. data engineer, mobile developer, DBA — created as `.claude/agents/<name>.md` |

## How it runs by itself (full autonomy)

```
IDEA ─► research ─► vision & PRD ─► UX design ∥ architecture ─► team huddle ─► codebase foundation ─► backlog & sprint 1
   ┌──────────────────────────────── every sprint ────────────────────────────────┐
   │ planning ─► daily standup ─► per story: requirements ─► design ─► build + pair │
   │ ─► code + security review ─► test ─► user testing ─► merge     (bugs loop back)│
   │ bench work for idle teammates · release notes ─► release ─► review ─► retro    │
   └──────────────────────────────────────────────────────────────── repeat ───────┘
```
- Product questions are decided by the **Product Owner**, technical ones by the **Architect**; every decision is logged in `docs/sdlc/decisions.md` and on the dashboard.
- **Only you decide**: spending money, new accounts or credentials, deploying to shared environments or production, going over budget, destructive actions, legal/compliance and real personal data. Everything else keeps moving.
- Type into Claude Code any time: questions get answered from the team's records; suggestions become backlog changes; "pause" stops after the current step.
- Prefer approving each step? Add `--guided` (or set `level: guided` in `docs/sdlc/PROJECT.md`).

## Watching: the dashboard

`/sdlc-team:office` (or `sdlc-dashboard --open`) opens `docs/sdlc/dashboard.html` — one self-contained file, no internet needed, refreshing every 30 s.

- **Office** — an animated floor plan: each teammate at their desk (bobbing while working, speech bubble with the task), everyone gathering in the standup corner, huddles and kick-offs in the meeting room, developer and reviewer side by side at the pair station, QA and UAT in the test lab, DevOps in the server room, and teammates waiting at **your office** door when they need you. New hires walk in; offboarded teammates leave. **Replay** the whole history at three speeds or scrub with the slider.
- **Analytics** — hours worked, agent runs, tokens (input / output / cache) and estimated cost per teammate and in total, utilization, spend over time against your budget, onboarding/offboarding history.
- **Overview, Board, Standups, Pairing, Reviews, Testing, Bugs, User testing, Releases, Activity, Documents, Team & flow.**

**How the numbers are measured:** hooks record every agent run's real start/stop time and the token counts from its transcript, plus the delivery lead's turns. Cost is an **API-equivalent estimate** using Anthropic's published per-token prices (editable in `docs/sdlc/budget.json`); on a Claude Pro/Max subscription you aren't billed per token — your plan's usage limits are what apply. "Hours" are agent working time; parallel agents overlap.

**Reports:** `/sdlc-team:report` writes `docs/sdlc/reports/<date>-team-report.md` (per-teammate hours, runs, tokens, cost, commits, reviews, bugs; delivery stats; headcount; budget; plus highlights, risks and a forecast).

**Budget:** `/sdlc-team:budget set 50` — the team warns at 80% and Claude Code asks you before starting any new agent once the limit is reached.

**Staffing:** `/sdlc-team:staff list | hire data-engineer "export pipeline" | offboard market-researcher "research done"`.

## All commands

| Start & run | Ceremonies & phases | Watch & manage |
|---|---|---|
| `/sdlc-team:idea "<idea>"` | `/sdlc-team:standup` | `/sdlc-team:office` |
| `/sdlc-team:onboard` | `/sdlc-team:sprint plan\|start\|review\|close` | `/sdlc-team:dashboard` |
| `/sdlc-team:autopilot start\|status\|stop` | `/sdlc-team:requirements` · `design` · `build` · `pair` · `review` · `test` · `uat` | `/sdlc-team:status` |
| `/sdlc-team:sdlc <one feature>` | `/sdlc-team:bugs list\|triage\|fix` | `/sdlc-team:report` |
| `/sdlc-team:init` | `/sdlc-team:release` · `deploy` | `/sdlc-team:budget` |
| | `/sdlc-team:discuss "<question>"` · `retro` | `/sdlc-team:staff` |

## Pushing the product to GitHub

In `docs/sdlc/PROJECT.md` → `## Autonomy`: `auto_push: none | feature-branches | all`. With `feature-branches` the team pushes branches and opens PRs automatically; with `all` it also pushes `main` after each accepted story (the deploy guard still asks for `main` unless you `export SDLC_GUARD_ALLOW_MAIN_PUSH=1`). Force pushes always ask.

## Safety

- **Deploy guard** (hook): asks before `terraform apply/destroy`, `kubectl apply/delete`, `helm upgrade`, mutating `aws` calls, `aws s3 rm`, `ansible-playbook` without `--check`, `docker push`, publishing packages, force or protected-branch pushes, `git reset --hard`, `DROP/TRUNCATE`, DB migrations. `SDLC_GUARD_DISABLE=1` turns it off for a session; `SDLC_GUARD_EXTRA` adds patterns.
- **Budget guard** (hook): asks before new agents once `usd_limit` is reached.
- **Production** and shared environments are always your decision, one environment at a time.
- No secrets or real personal data in docs, logs or commits; testing is local unless you approve otherwise.

## What lands in your product's repo

```
docs/sdlc/  PROJECT.md · team.md · budget.json · decisions.md · activity.jsonl · dashboard.html (git-ignored)
            discovery/ · prd.md · design/ (wireframes) · architecture/ (ADRs) · backlog.md
            sprints/ · standups/ · meetings/ · bugs/ · bench/ · releases/ · reports/
            <story>/ STATUS · requirements · design · build log · pairing · reviews · tests · UAT · summary
.claude/agents/   specialists the team hired for this project
```

## Cost & speed

A story typically takes 8–14 agent runs; a sprint of 5 stories with bench work can be 60+. Set a budget, use `--no-pair`/`--no-uat` for small things, and change models per agent in `plugins/sdlc-team/agents/*.md` (`model: sonnet | opus | haiku | inherit`).

## Customize

- `docs/sdlc/PROJECT.md` (per product): autonomy, auto_push, deploy targets, sprint capacity, bench parallelism, team rules.
- `plugins/sdlc-team/skills/sdlc/playbook.md`: the whole operating model.
- `plugins/sdlc-team/agents/*.md`: each teammate's job description, tools and model.
- Validate after edits: `claude plugin validate ./plugins/sdlc-team`

`examples/sample-dashboard.html` shows the dashboard with a simulated day of work.

Requires Claude Code, git and `bash` (Git Bash on Windows). `python3` or `jq` optional.
