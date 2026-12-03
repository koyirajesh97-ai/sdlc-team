# Verification report

## 4.1.0 baseline

Run December 2, 2026 against an archive of commit `46d1c48cb9da702090d5adf170ae94bd61586eaf` on Linux, with Node.js 24.22.3, npm 11.19.1, Bash, jq 1.7, Python 3.12.14, Playwright 1.65.2 and Chromium 156.0.8078.79.

| Check | Result | Evidence |
| --- | --- | --- |
| Presence tests | 24 passed | `node --test plugins/sdlc-team/office/server/test/presence.test.mjs` |
| Deployment guard default policy | 56 passed | `bash plugins/sdlc-team/tests/run-guard-tests.sh plugins/sdlc-team/scripts/deploy-guard.sh plugins/sdlc-team/tests/guard-cases.txt` |
| Deployment guard development environment policy | 12 passed | Same runner with `SDLC_GUARD_AUTO_ENVS='dev|qa'` and `guard-auto-envs.txt` |
| Existing office end to end | 31 passed | `PLAYWRIGHT=/tmp/sdlc-audit-playwright/node_modules/playwright CHROME=/usr/bin/chromium node plugins/sdlc-team/office/test/live.e2e.cjs`. Exercises startup, streamed fixture presence, alerts and sound, meetings, story navigation, replay, outage detection and reconnect. |
| Office build | Passed | In `plugins/sdlc-team/office/web`, `npm ci --cache /tmp/sdlc-audit-npm` and `npm run build -- --outDir /tmp/sdlc-baseline-dist`. The existing tracked JS and CSS asset names match the build. |
| npm registry advisories | 0 reported | `npm audit --cache /tmp/sdlc-audit-npm --json` against the office lockfile |
| Shell, Python and JSON sanity checks | Passed | `bash -n` on plugin Bash scripts and executables, `python3 -m py_compile` on the office demo, and `jq empty` on JSON configuration files |

The README's directory argument to `node --test` fails with `MODULE_NOT_FOUND` on Node 24. The named test file works. The deploy-guard runner prints failures and still exits successfully, including with missing arguments. The recorded guard passes are based on the reported counts. The npm install initially failed because the default npm cache was unwritable. The retry with a writable cache succeeded. npm reported a deprecation for `three-mesh-bvh@0.7.8` and an uncovered install script for esbuild. Runtime compatibility beyond the tested Node/Chromium versions remains open.

The office end-to-end suite uses synthetic events and is evidence for the existing viewer. It does not exercise native plugin installation, real agent work, provider credentials or a 5.0 workflow. Claude Code was absent. The installed Codex CLI reported `0.172.0-alpha.2`. Baseline verification did not authenticate either native runtime.

## Local intake milestone

Run December 2, 2026 on Node.js 24.22.3 and Chromium 156. The local application checks were recorded through `d481426693bff7618b4e46600cd0b69948df1855`.

| Check | Result | Evidence |
| --- | --- | --- |
| Office HTTP helpers and presence | 27 passed | `node --test plugins/sdlc-team/office/server/test/*.test.mjs` |
| Office Markdown | 3 passed | `node --test plugins/sdlc-team/office/web/test/*.test.mjs` |
| Guard fixtures | 68 passed | Both baseline guard tables with the corrected runner |
| Office bundle and Chromium | Build and 31 browser checks passed | Same commands as baseline, with the rebuilt office bundle from `a3fcc7adde1dd828f7eb74d9a64c4fa3fef473c9` |
| Standalone service and native adapters | 15 passed | `SDLC_VERIFY_CODEX=1 node --test platform/*.test.mjs tests/*-intake.test.mjs`. Includes two competing worker processes, recovery after an abandoned claim, API owner and origin checks, restart, provider failure sanitization and rejection of cross-tenant reads/actions. |
| Standalone Chromium | Passed | `PLAYWRIGHT=/tmp/sdlc-audit-playwright/node_modules/playwright CHROME=/usr/bin/chromium node platform/test/browser.mjs`. Verifies owner login, canonical backlog search and status filters, submission, pause/resume/cancel, plan display with a deterministic provider response, and disconnect on a mobile viewport. |
| Native Codex | Passed for installation and MCP execution | Codex CLI `0.172.0-alpha.2`, temporary profile, marketplace installation, skill discovery, and authenticated `submit_intake`, `get_intake`, and `list_intakes` against the standalone API and temporary SQLite. No authenticated model turn. |
| Native Claude Code | Passed for legacy installation and session hooks | Official npm CLI `2.1.334`, temporary profile, marketplace addition, user-scope plugin installation, enabled plugin listing and manifest validation. Starting and exiting a session produced the expected start and end activity events. The upgraded plugin discovered the new intake skill. Its helper submitted and retrieved durable records through the same HTTP API. No authenticated model turn. |
| Canonical tracker | Passed | `node scripts/implementation-tracker.mjs --check`. Isolated checks also rejected cyclic dependencies and stale generated reports. |
| GitHub Actions | Passed | Office, guards, platform, tracker and both Chromium suites on `d481426693bff7618b4e46600cd0b69948df1855`. The optional Codex-native install smoke ran locally. [CI run](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/46969933405) |

## 5.0 acceptance demonstrations

A partial result records the specific evidence obtained for the local milestone. Real provider, product release and organization scenarios need independent evidence.

| ID | Scenario | Result and evidence |
| --- | --- | --- |
| 1 | Install and run Claude Code plugin | Passed for installation and actual session hooks. The new intake skill was discovered, and its helper passed a separate HTTP integration test. |
| 2 | Install and run Codex plugin | Passed for installation, skill discovery and actual MCP tool execution. |
| 3 | Start web app with authorized API provider | Blocked for live OpenAI. Local HTTP service and provider contract exercised with synthetic responses. |
| 4 | Submit a plain-English idea | Passed through authenticated Chromium UI and native Codex MCP. Task IDs came from persisted SQLite records. |
| 5 | Generate sourced research, requirements and backlog | Partial. Structured requirements and backlog rendered from a synthetic provider response. The owner can import the resulting stories into a project. Sourced research remains open. |
| 6 | HR configures an appropriate team | Open. |
| 7 | Assign a task manually in owner chat | Passed for local project conversations. The authenticated owner can convert a message into assigned work, then reassign it from the project board. |
| 8 | Developer implements in isolation | Partial. The local command provisions separate exact-revision worktrees. An isolated developer runner and actual implementation remain open. |
| 9 | Enforce developer self-tests | Partial. Unverified exact-commit GitHub evidence blocks a developer handoff. Automated developer execution and the full self-test workflow remain open. |
| 10 | Independent QA executes additional tests | Open for a product generated by the platform. |
| 11 | Observe actual QA browser in testing lab | Open. |
| 12 | Create a defect from a failing test | Open. |
| 13 | Assign a fix and verify retest | Open. |
| 14 | AI timeout triggers owner alert | Passed in local intake. A simulated hung transport hit the real request deadline and created an authenticated, owner-visible incident. External alert delivery remains open. |
| 15 | Recover after worker restart | Passed at queue and intake boundaries. An abandoned claim was recovered and a new worker finished from a saved plan without a second provider request. |
| 16 | Create a custom administration role | Passed in Chromium. The owner created, published, edited, and restored a persisted role version. |
| 17 | Hire using the approved role | Passed in Chromium. A recorded hire required a published role. Store tests verify version pinning after publication and history retention after offboarding. |
| 18 | Edit, evaluate, publish and roll back a skill | Partial. Chromium verified drafting, static validation, publication, and rollback. Separate execution-based skill evaluation remains open. |
| 19 | Generate a sourced technology learning proposal | Open. |
| 20 | Apply approved skill improvements | Open. |
| 21 | Run a real multi-agent standup | Open. |
| 22 | Verify scheduled breaks and shift handovers | Partial. Legacy presence schedules pass synthetic tests. Durable handovers remain open. |
| 23 | Observe actual employee work in the office | Partial. Native Claude lifecycle hooks emitted real session events. The office Chromium suite exercises synthetic employee work. |
| 24 | Open a product pull request with trusted evidence | Open for platform-generated work. |
| 25 | Block an unauthorized deployment | Partial. Legacy hook guard fixtures passed. Enforced release authority remains open. |
| 26 | Verify budget enforcement | Passed for the local estimated allowance. Concurrent attempts could not exceed that allowance, and exhausted work paused before calling the provider. Live provider billing was unverified. |
| 27 | Verify project and tenant isolation | Partial. Project-scoped work items and tenant-scoped records passed isolation checks. Hosted identity and membership authorization remain open. |
| 28 | Celebrate only after verified release milestone | Open. |


## Operations and organization milestone

The application revision `b793ed10cdb0042aabf4b5f679e896175e46586a` was checked using Node.js 24.22.3 and Chromium 156.

| Check | Result | Evidence |
| --- | --- | --- |
| Platform and native adapters | 71 passed | `SDLC_VERIFY_CODEX=1 node --test platform/*.test.mjs tests/*-intake.test.mjs`. Includes SQLite migration, stale-lease protection, checkpoint recovery, encrypted vault, provider-paused startup, token receipts, concurrent budget contention, timeout incident, organization versioning, work item scoping, and backup recovery. |
| Standalone mobile Chromium | Passed | `PLAYWRIGHT=/tmp/sdlc-audit-playwright/node_modules/playwright CHROME=/usr/bin/chromium node platform/test/browser.mjs`. Exercises plan display from a deterministic provider, owner references, checkpoint history, budget incident acknowledgement and resolution, projects, work items, roles, and employee lifecycle. |
| Local task worktrees | 4 passed | `node --test platform/worktree.test.mjs` against disposable Git repositories. Separate files and branches, exact revisions and clean-only cleanup. |
| Revision verifier | 9 passed | `node --test platform/quality.test.mjs platform/verify-revision.test.mjs`. With the repository's trusted policy, the CLI accepted the exact SHA for the published push run and rejected a different SHA for that run. [Verified push run](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/47022189381) |
| Hosted application milestone | Passed | Office, browser, guard and platform jobs on `b793ed10cdb0042aabf4b5f679e896175e46586a`. [CI run](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/47023832813) |

Provider calls in the local suite used deterministic or hung synthetic transports. Live credentials and billing were unavailable, and the worktree tests did not execute a developer agent.


## Project workflow increment

The assignment revision `7e6e03ad59a63bcb230546c68ec7ba6216a7d4ee` passed 73 platform and native-adapter tests and the mobile Chromium smoke on December 3, 2026. Tests covered same-project membership, stale revisions, tenant isolation, leave, offboarding, and reassignment. Offboarding removes eligibility while keeping the prior assignment visible until the owner clears or changes it. The additive migration preserves existing work items and events. [Hosted CI](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/47135064717)

The plan import revision `1bb7e33cf1c00e7912d0a71a648abb5c633e15c3` passed 76 platform and native-adapter tests. Mobile Chromium imported a completed plan twice and showed a single story in the destination project. Unit tests cover persisted receipts, archived projects, tenant boundaries, incomplete intakes and rollback after an interrupted batch. Browser checks also cover removing and restoring project membership on assigned work.

The prerequisites revision `f4a4b48bc1c18eaa972f149549afb5dc9272d86b` passed 79 platform and native-adapter tests. Unit tests cover cross-project and cross-tenant prerequisites, cycle detection, stale revisions, transactional audit writes, and reopening restrictions. Chromium verified that unfinished prerequisites block starting work and completing them unlocks the state transition.


## Planning, conversations, skills and quality gates

- `517ee762f3325c55149da65e40b92afdbe6030ea` passed 95 platform and native-adapter checks and mobile Chromium. Chromium created and activated a sprint, assigned work to it, reached a roadmap milestone, recorded an owner conversation and converted a message into an assigned work item. It verified the content-minimized project activity feed and the skill draft, validation, publication and rollback flow. [Hosted planning run](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/47148180069)
- `b93c7f41fa1abbd8e86ee153901d17c6dcd48e7d` passed 104 platform and native-adapter checks and the expanded Chromium workflow. Handoff tests check exact revision and immutable receipts. Manual QA/UAT tests check criterion coverage, stale evidence, authorization and the passing-QA prerequisite. In a separate live check, the owner HTTP endpoint verified four required jobs for exact commit `517ee762f3325c55149da65e40b92afdbe6030ea`, refused a mismatched commit, and reported the receipt stale after a work-item edit. [Source GitHub run](https://github.com/koyirajesh97-ai/sdlc-team/actions/runs/47148180069)

Browser tests use deterministic provider responses and a GitHub verification fixture. QA and UAT records made through this interface are manual owner attestations. Independent execution and governed deployment remain open.

- `f5afa08043cacfcf7af8e25462b40608d5cc9e38` passed 106 platform and native-adapter tests and mobile Chromium. A work item remained pinned to its original skill version after publication rollback. Tests verify the additive migration, immutable history, and tenant and active-version restrictions.
