# sdlc-team

An AI office for Claude Code. Thirteen AI teammates — product owner, market researcher, requirements analyst, UX designer, UAT tester, solution architect, developer, code reviewer, QA engineer, security reviewer, DevOps engineer and tech writer, led by your main session as delivery lead — take a plain-English idea (`/sdlc-team:idea`) or a half-built repo (`/sdlc-team:onboard`) and run the product lifecycle on autopilot: research, PRD, UX, architecture, sprints with standups and pair programming, reviews, testing, bug fixing, UAT, docs and releases. Hooks measure each teammate's real working time and tokens; `/sdlc-team:office` opens an animated office with analytics, budgets and staffing.

Install (from the folder or git repo that holds this plugin's marketplace):

```text
/plugin marketplace add <path-or-git-url-of-sdlc-team-marketplace>
/plugin install sdlc-team@sdlc-team-marketplace
```

Process: `skills/sdlc/playbook.md` · agents: `agents/` · dashboard template: `dashboard/` · helpers on PATH: `bin/sdlc-log`, `bin/sdlc-dashboard`, `bin/sdlc-report` · hooks: `hooks/hooks.json` + `scripts/`. See the repository README for usage, safety and customization.
