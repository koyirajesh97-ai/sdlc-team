# SDLC Team 5.0 development changelog

## December 2, 2026

- Added a durable local SQLite queue with tenant-scoped tasks, idempotent submission, dependency checks, atomic claims, lease fencing and bounded retries.
- Added a standalone owner interface and API for product intake, plan display, task controls and implementation backlog review. The server can generate structured plans through OpenAI Responses.
- Packaged a Codex skill and MCP tools and a Claude Code intake skill that use the shared intake API. Retained the existing Claude workflows and office entry points.
- Hardened legacy office file handling, event polling and telemetry. Rebuilt the office Markdown renderer.
- Established GitHub verification and canonical tracking for the 32 epics and 160 baseline tasks.

Release acceptance remains open. See the [test report](TEST_REPORT.md) and [remaining work](BLOCKERS.md).
