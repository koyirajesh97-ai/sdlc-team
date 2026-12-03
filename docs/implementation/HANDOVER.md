# SDLC Team 5.0 handover

Continue on `sdlc-codex`, based on `main` revision `46d1c48cb9da702090d5adf170ae94bd61586eaf`. The current milestone includes local product intake, operations, organization records, and project work. The [task tracker](tasks.json) records the remaining work and the [test report](TEST_REPORT.md) records the evidence.

## Run locally

Use Node.js 24 LTS. Start the independent intake console with `node platform/main.mjs` after loading the owner token. Load an authorized OpenAI API key or the encrypted vault key to enable planning. Open `http://127.0.0.1:4317/`. Details and environment variables are in the [standalone instructions](../../platform/README.md).

Install and configure the native [Codex plugin](../../plugins/sdlc-team-codex/README.md) for access to the same queue. The [Claude Code shared intake skill](../../plugins/sdlc-team/README.md#shared-product-intake) uses the same API. The existing 4.1.0 operating model and 3D office remain available.

## Verify

```sh
node scripts/implementation-tracker.mjs --check
node --test platform/*.test.mjs tests/*-intake.test.mjs
node --test plugins/sdlc-team/office/server/test/*.test.mjs plugins/sdlc-team/office/web/test/*.test.mjs
```

Set `SDLC_VERIFY_CODEX=1` for the installed Codex CLI smoke. The [test report](TEST_REPORT.md) includes the guard and Chromium commands. The tracker and guides describe a local branch milestone. Published plugin versions, production deployment, and merging into main require the separate release process.

## Resume in dependency order

1. Complete the live OpenAI intake check with an approved key. Verify provider-specific costs before broadening execution past the local estimated allowance.
2. Connect owner conversations and persisted project assignments to durable employee execution and replies. Extend local owner access with scoped identities and permissions before hosting.
3. Connect task worktrees, trusted CI handoffs, and acceptance records to isolated developer execution and independent QA and UAT before enabling autonomous repository changes or releases.
4. Continue the organization, testing, operations and release scenarios in the [master plan](MASTER_PLAN.md).

Edit `tasks.json` when evidence changes and regenerate `TASKS.md` and `PROGRESS.md` with `node scripts/implementation-tracker.mjs`.
