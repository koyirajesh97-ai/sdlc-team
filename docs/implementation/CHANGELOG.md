# SDLC Team 5.0 development changelog

## December 2, 2026

- Added a durable local SQLite queue with tenant-scoped tasks, idempotent submission, dependency checks, atomic claims, lease fencing and bounded retries.
- Added a standalone owner interface and API for product intake, plan display, task controls and implementation backlog review. The server can generate structured plans through OpenAI Responses.
- Packaged a Codex skill and MCP tools and a Claude Code intake skill that use the shared intake API. Retained the existing Claude workflows and office entry points.
- Hardened legacy office file handling, event polling and telemetry. Rebuilt the office Markdown renderer.
- Established GitHub verification and canonical tracking for the 32 epics and 160 baseline tasks.

### Operations and organization increment

- Added fenced attempt history, product-plan checkpoints, and owner-visible intake incidents with acknowledgement and resolution.
- Added encrypted local OpenAI storage, a persistent estimated allowance with atomic reservations, provider-reported tokens, and console access while planning is paused.
- Added local projects, append-only decision records, typed project work items, role publication and rollback, and versioned employee records.
- Added task-specific Git worktree commands, exact-revision CI verification, and verified SQLite snapshots.

## December 3, 2026

- Added manual project work assignments with membership eligibility, revision checks, and preserved history.
- Added owner-approved import of a completed intake plan into project stories, with one durable receipt per project and intake.

- Added same-project work-item prerequisites with cycle rejection and revisioned history. Starting or completing dependent work requires completed prerequisites.

- Added project sprints, a state-based work board, roadmap milestones, and owner conversations that convert messages into assigned work.
- Added project activity, versioned Markdown skills, and static validation as a publication gate.
- Added exact-commit developer handoffs backed by live GitHub Actions verification and revision-bound manual QA and UAT.

- Added exact skill-version pins on project work. Publishing and rollback preserve existing pins.

Release acceptance remains open. See the [test report](TEST_REPORT.md) and [remaining work](BLOCKERS.md).
