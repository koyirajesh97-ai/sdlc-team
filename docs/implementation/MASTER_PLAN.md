# SDLC Team 5.0 master plan

Deliver an AI development organization that takes a product idea through discovery, staffed work, isolated implementation, independent testing and governed release. Support standalone API execution, native Claude Code and native Codex through a shared domain model.

## Verified starting point

The development branch `sdlc-codex` was created from the verified `main` revision `46d1c48cb9da702090d5adf170ae94bd61586eaf` on December 2, 2026. The initial remote ref check returned only `main` for the two branch names. The baseline application is version 4.1.0.

Use [tasks.json](tasks.json) as the source of truth for the 32 epics and 160 baseline tasks. Preserve the baseline IDs and add any narrower task under the same epic using a suffix such as `SDLC-016.1`. Run `node scripts/implementation-tracker.mjs` after updating task records. Run `node scripts/implementation-tracker.mjs --check` to validate the records and confirm the generated files are current.

## Dependency order

| Phase | Delivery focus | Exit evidence |
| --- | --- | --- |
| A | Repository audit, branch, baseline, architecture and tracker | Baseline test results, verified branch ancestry, audit findings and validated backlog |
| B | Runtime contracts, security, credentials and orchestration | An authorized job persists, respects policy and recovers safely |
| C | Organization, HR, roles, skills, administration and projects | Authorized staff and versioned configuration can drive persistent project work |
| D | Workspaces, developer gates, independent QA and GitHub | An exact revision passes checks and reaches a reviewed pull request |
| E | Live testing, actual activity, incidents, chat and approvals | Owner observes test evidence, assigns work, encounters a recorded incident and approves a governed action |
| F | Web workflows, office, learning, schedules and culture | Office follows execution data and employees hand over work according to configured schedules |
| G | Integrations, analytics, infrastructure and release readiness | Tenant and integration boundaries hold through a reproducible release rehearsal |

The first end-to-end milestone is an authenticated standalone owner submitting an idea, creating a durable tracked job and observing the authorized execution result after restarting the worker. Keep legacy Claude workflows and the office operational during migration. Validate the native entry points separately.

## Completion criteria

Update task state as work progresses. Record actual checks, revision and evidence before moving a task to `DONE`. Observe the applicable acceptance demonstrations with local repositories, synthetic data and approved credentials. Keep unresolved external checks in the tracker and release notes. Push verified increments to `sdlc-codex` and open a pull request when the branch is ready for review.
