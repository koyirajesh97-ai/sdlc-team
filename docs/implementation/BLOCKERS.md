# Open requirements and blockers

| Scope | Current gap | Tracking |
| --- | --- | --- |
| Live OpenAI plan | The execution workspace had no authorized standalone API key. The provider request was exercised against a deterministic transport. | SDLC-011, SDLC-012, SDLC-031 |
| Native model workflow | CLI installation and local integration can be checked without model calls. End-to-end authenticated Claude and Codex model turns still need approved accounts and test budgets. | SDLC-007, SDLC-008, SDLC-010, SDLC-097 |
| Organization and project isolation | Local project, work item, role and employee records are tenant-scoped. Hosted organization membership, project authorization and hosted credential management remain open. | SDLC-021, SDLC-026, SDLC-081 |
| Autonomous execution and release | Local task worktrees, trusted CI handoffs and manual QA/UAT records are available. Isolated developer execution, independent QA/UAT, live browser control and release authority remain open. | SDLC-041–065, SDLC-076–080, SDLC-098 |
| Durable controls and cost | Intakes have fenced checkpoints, attempt history, provider-token receipts and an atomic estimated allowance. Multi-step task deadlines, organization controls, automatic pricing, billing reconciliation and budgets for other providers remain open. | SDLC-016, SDLC-019, SDLC-020, SDLC-086–090 |
| Product and operations | Owner-supplied research references and local role and employee workflows are available. Owner project conversations can create assigned work. Verified external research, employee messaging and replies, automated staffing, learning, external incident escalation, schedules, integrations and broader analytics remain open. | [Full backlog](TASKS.md) |
| Licensing | The Claude manifest declares MIT. The tracked baseline still lacks the corresponding root license text, confirmed copyright attribution, and a third-party notice inventory. | SDLC-001, [Security review](SECURITY_REVIEW.md) |

Keep the legacy office and standalone owner endpoint on loopback. Shared hosting requires a separately verified authorization, execution and credential boundary.
