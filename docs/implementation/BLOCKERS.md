# Open requirements and blockers

| Scope | Current gap | Tracking |
| --- | --- | --- |
| Live OpenAI plan | The execution workspace had no authorized standalone API key. The provider request was exercised against a deterministic transport. | SDLC-011, SDLC-012, SDLC-031 |
| Native model workflow | CLI installation and local integration can be checked without model calls. End-to-end authenticated Claude and Codex model turns still need approved accounts and test budgets. | SDLC-007, SDLC-008, SDLC-010, SDLC-097 |
| Organization and project isolation | The queue scopes records by tenant. The application serves one local owner and has no organization membership, project authorization, or hosted credential store. | SDLC-021, SDLC-026, SDLC-081 |
| Autonomous execution and release | Sandboxed developer worktrees, trusted exact-commit test evidence, independent QA/UAT, live test control and release authority require implementation. No autonomous workflow has shipped code or opened a PR. | SDLC-041–065, SDLC-076–080, SDLC-098 |
| Durable controls and cost | The engine fences task state changes and limits retries. Checkpoint history, task deadlines, organization controls, usage accounting, exact provider pricing and atomic spending reservations remain open. | SDLC-016, SDLC-019, SDLC-020, SDLC-086–090 |
| Product and operations | Sourced discovery, staff and role management, learning, owner chat, incident escalation, schedules, integrations and analytics remain active backlog areas. | [Full backlog](TASKS.md) |
| Licensing | The Claude manifest declares MIT. The tracked baseline still lacks the corresponding root license text, confirmed copyright attribution, and a third-party notice inventory. | SDLC-001, [Security review](SECURITY_REVIEW.md) |

Keep the legacy office and standalone owner endpoint on loopback. Shared hosting requires a separately verified authorization, execution and credential boundary.
