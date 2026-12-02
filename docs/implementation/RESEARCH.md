# Technology and product research

Reviewed official documentation on 2026-12-02. This review informs [architecture decisions](ARCHITECTURE.md). Product comparisons are based on published documentation. Installation, runtime behavior, and workload limits require separate test evidence.

## Runtime and architecture comparisons

| Option | Observed capability | Application to SDLC Team |
| --- | --- | --- |
| Codex | Plugin packaging and marketplaces support distributing Codex-compatible manifests with skills and integrations. | Keep Codex discovery and execution details in its own adapter. Test native discovery and execution separately. [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins) |
| Claude Code | Claude plugins combine host-specific agents, skills, hooks, and native installation. | Preserve the baseline Claude-only workflows while migrating state and policies to shared executable services. [Claude Code plugins](https://code.claude.com/docs/en/plugins/overview) |
| OpenHands | The project offers coding-agent execution and SDK surfaces. | Evaluate as an optional worker runtime when sandbox and permission contracts exist. Keep ownership of organization and release records in SDLC Team. [OpenHands documentation](https://docs.openhands.dev/overview/introduction) |
| OpenAI Responses API | Structured Outputs supports JSON Schema-constrained responses for compatible models. | Use server-side direct API intake with validation. Treat schema-valid model content as a draft requiring provenance or review where applicable. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) |
| Temporal | Durable workflows and activities provide a runtime for work that spans interruptions. | Reevaluate for distributed orchestration. External side effects still need idempotency or reconciliation. [Temporal documentation](https://docs.temporal.io/) |
| SQLite and PostgreSQL | SQLite uses a serialized writer model. PostgreSQL provides server-based concurrency and row-level policies. | SQLite supports single-host installs. Evaluate PostgreSQL for hosted isolation and concurrent workers after workload tests define requirements. [SQLite transactions](https://sqlite.org/lang_transaction.html) · [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) |
| AI SDK | A multi-provider SDK offers a common model-facing interface. | Evaluate when the second provider lands. Preserve per-provider capabilities, retry rules, costs, credentials, and approved routing. [Vercel AI SDK](https://vercel.com/docs/ai-sdk) |
| Docker and Firecracker | Containers offer a configurable local runtime. MicroVMs provide a separate VM isolation boundary for hosted workloads. | Start with a documented local-isolation threat model and evaluate hosted microVMs before onboarding untrusted tenants. [Docker Engine security](https://docs.docker.com/engine/security/) · [Firecracker](https://firecracker-microvm.github.io/) |
| Playwright and noVNC | Playwright tests Chromium, Firefox, and WebKit and supports trace artifacts. noVNC provides browser-based access to a VNC session. | Collect test artifacts independently of a live display. Evaluate an authenticated gateway and explicit transfer of input ownership for manual takeover. [Playwright browsers](https://playwright.dev/docs/browsers) · [noVNC](https://github.com/novnc/noVNC) |

## UI patterns

- VS Code's workbench uses a navigation rail and persistent editor, sidebar, and panel regions. Adopt a similar clear separation of navigation, current work, and diagnostic evidence as application scope grows. [VS Code user interface](https://code.visualstudio.com/docs/getstarted/userinterface)
- Linear organizes work into projects, milestones, and linked issues. GitHub Issues connects work records to the code delivery system. Link tasks to evidence and revision identifiers and maintain navigable dependencies. [Linear projects](https://linear.app/docs/projects) · [GitHub Issues](https://github.com/features/issues)
- Gather makes spatial presence and informal rooms discoverable. Map office interactions to persisted employee, meeting, and test session records and expose the same actions through keyboard-accessible lists. [Gather](https://www.gather.town/) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Compatibility and verification

| Area | Evidence | Decision |
| --- | --- | --- |
| Node.js | The execution environment reported Node 24.22.3 and npm 11.19.1. Node's release schedule identifies supported LTS lines. Its SQLite API documentation flags release-candidate status in the recent Node 24 line. | Use the exercised LTS line for local verification and record the supported minimum in the runtime package. Test database behavior on the minimum before claiming compatibility. [Node releases](https://nodejs.org/en/about/previous-releases) · [Node 24 SQLite](https://nodejs.org/download/release/v24.22.2/docs/api/sqlite.html) |
| Legacy office | The existing manifest declares React and React DOM 18, React Three Fiber 8, Drei 9, Three.js 0.170, and Vite 6. | Preserve the existing lockfile and validate any security upgrade against the baseline behavior. |
| New web dependencies | Fastify and Next.js document their own integration and release requirements. | Use Node HTTP and browser primitives for the initial local surface. Introduce framework dependencies when the route and component scope warrants a compatibility test. [Fastify](https://fastify.dev/docs/latest/) · [Next.js](https://nextjs.org/docs) |
| Workspace tooling | pnpm workspaces support multiple packages. Turborepo adds shared task configuration and caching. | Revisit when package boundaries and CI timings show a need. [pnpm](https://pnpm.io/workspaces) · [Turborepo](https://turborepo.dev/docs) |
| Security advisories | The GitHub Advisory Database publishes ecosystem advisories. Actual installed versions and dependency chains determine applicability. | Use the lockfile scan and advisory IDs in the test and security reports. Verify fixes and regressions before updating dependency ranges. [GitHub Advisory Database](https://github.com/advisories) |

The npm registry `latest` tag reported the following versions on the review date. The Node column is package metadata where available. These are candidate versions for a compatibility spike. Package engine ranges cover the runtime prerequisite only. [npm registry](https://registry.npmjs.org/)

| Package | Registry latest | Declared Node range |
| --- | --- | --- |
| TypeScript | 7.0.2 | >=16.20.0 |
| React | 19.3.1 | >=0.10.0 |
| Vite | 8.4.1 | ^20.19.0 or >=22.12.0 |
| Next.js | 16.5.0 | >=20.9.0 |
| Fastify | 5.12.8 | See the [Fastify LTS policy](https://fastify.dev/docs/latest/Reference/LTS/) |
| Drizzle ORM | 0.45.4 | Unspecified in query result |
| Temporal TypeScript client | 1.27.0 | >=20.3.0 |
| Playwright test runner | 1.65.2 | >=20 |
| Codex CLI | 0.173.0 | >=16 |

Repository verification uses the current stable releases observed on December 2, 2026, with actions pinned to the published release commits. Checkout credentials are disabled in test steps. [Checkout v7.0.1](https://github.com/actions/checkout/releases/tag/v7.0.1) · [Setup Node v7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0) · [Playwright 1.65.2](https://www.npmjs.com/package/playwright/v/1.65.2)
