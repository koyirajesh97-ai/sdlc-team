# sdlc-team

An AI office for Claude Code. Thirteen AI teammates — product owner, market researcher, requirements analyst, UX designer, UAT tester, solution architect, developer, code reviewer, QA engineer, security reviewer, DevOps engineer and tech writer, led by your main session as delivery lead — take a plain-English idea (`/sdlc-team:idea`) or a half-built repo (`/sdlc-team:onboard`) and run the product lifecycle on autopilot: research, PRD, UX, architecture, sprints with standups and pair programming, reviews, testing, bug fixing, UAT, docs and releases. Hooks measure each teammate's real working time and tokens; `/sdlc-team:office` opens an animated office with analytics, budgets and staffing.

Install (from the folder or git repo that holds this plugin's marketplace):

```text
/plugin marketplace add <path-or-git-url-of-sdlc-team-marketplace>
/plugin install sdlc-team@sdlc-team-marketplace
```

Process: `skills/sdlc/playbook.md` · agents: `agents/` · dashboard template: `dashboard/` · helpers (put on PATH by a SessionStart hook): `tools/sdlc-log`, `tools/sdlc-meeting`, `tools/sdlc-office`, `tools/sdlc-hire`, `tools/sdlc-report`, `tools/sdlc-dashboard`, `tools/sdlc-statusline` · hooks: `hooks/hooks.json` + `scripts/`. See the repository README for usage, safety and customization.


## Shared product intake

Use `/sdlc-team:project-intake` to submit a product idea to the same durable queue used by the web and Codex interfaces, list saved intakes, or check one by task ID. Start the [standalone intake platform](../../platform/README.md) on the same machine, then launch Claude Code with the same `SDLC_OWNER_TOKEN` and optional `SDLC_PORT` in its environment. Keep the platform's provider API key in the platform process. The plugin helper connects only to IPv4 loopback and uses the owner token for the local API.
