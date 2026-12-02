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

## Demonstrations

None of the 28 version 5.0 acceptance demonstrations were exercised by the 4.1.0 baseline suites. Record a version 5.0 run with scenario number, exact revision, environment, commands, result and artifact references before assigning a passing result.
