# Standalone product intake

Run locally with Node.js 24 LTS. No Claude Code, Codex, or JavaScript package installation is required. The service listens on IPv4 loopback and accepts an owner token on each API request.

From the repository root, generate an owner token, load your authorized OpenAI API key using your preferred secret manager or a shell prompt, and start the server.

```bash
export SDLC_OWNER_TOKEN="$(openssl rand -hex 32)"
read -rsp 'OpenAI API key: ' OPENAI_API_KEY
printf '\n'
export OPENAI_API_KEY
node platform/main.mjs
```

Open [Product intake](http://127.0.0.1:4317/) and paste the owner token. Use it to submit ideas and inspect the current queue, product vision, requirements, prioritized backlog, and open questions. The UI keeps the token in memory for the connected session. Disconnect to clear it. Open **Implementation backlog** to inspect canonical delivery counts and filter the tasks by state or search term.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SDLC_OWNER_TOKEN` | Required | Random URL-safe owner credential, 32–256 characters |
| `OPENAI_API_KEY` | Unset | Server-only credential for the OpenAI Responses API |
| `SDLC_OPENAI_MODEL` | `gpt-4.1-mini` | Authorized model with structured outputs support |
| `SDLC_PORT` | `4317` | TCP port on `127.0.0.1` |
| `SDLC_DATABASE` | `platform/.data/intake.sqlite` | SQLite path, relative to the current directory if supplied |

The worker sends each submitted idea to OpenAI with response storage disabled. Use ideas you are authorized to share with the provider. The local database contains plaintext ideas and plans. Keep the database outside version control and restrict filesystem access. The owner token grants access to local API data. This setup is intended for one owner on one machine.

Pending work survives shutdown. An interrupted lease is reassigned after expiry, which can take up to 60 seconds. Timeouts and retryable provider failures use at most three attempts. An interruption can repeat a provider request even though the store commits a task result once. Product plans contain AI-drafted requirements and backlog items. Sourced research, spending caps, and artifact generation are future milestones.

## HTTP API

Send `Authorization: Bearer <owner-token>` with each request.

- `POST /api/intakes` accepts JSON with an `idea` string. Reuse the same `Idempotency-Key` on a retried submission to retrieve the original task. A different idea with the same key returns HTTP 409.
- `GET /api/intakes` lists the latest intake tasks.
- `GET /api/intakes/:id` returns a specific intake task.
- `POST /api/intakes/:id/pause`, `/resume`, and `/cancel` control eligible intakes. Only queued work can be paused. Cancelling running work fences any later result and signals the worker at its next heartbeat. A provider request already sent may still incur charges.
- `GET /api/implementation-backlog` reads the canonical repository tracker.

Run checks with `node --test platform/*.test.mjs`. The intake integration tests exercise the HTTP API and persistent worker using a deterministic provider transport. A live OpenAI smoke test requires an authorized credential.

To run the browser smoke with locally installed Playwright and Chromium, set `PLAYWRIGHT` to the absolute path of the installed package and optionally set `CHROME` to a system Chromium executable. The check uses an in-memory database and a synthetic provider response.

```sh
node platform/test/browser.mjs
```

## Provider pause and local spending allowance

The server can start with the owner token alone. The owner console remains available and new work stays queued until the service is restarted with a configured key.

To limit estimated spending, set both `SDLC_INTAKE_BUDGET_MICROS` and `SDLC_INTAKE_REQUEST_MICROS` before starting the server. Each unit is one millionth of a US dollar. For example, `1000000` and `10000` reserve one cent per provider attempt with a total allowance of one dollar. Choose the per-request estimate for your model and expected request size. A reservation is retained on failure or interruption because the provider may have billed an in-flight request. Retries need new reservations. The allowance and reserved total persist across restarts. Starting with neither variable preserves the saved policy. To increase the cap, restart with both updated values and resume paused tasks from the console.

The allowance limits the configured estimate. Provider-reported token counts are recorded separately when available. Check the provider's usage and billing for actual charges.

## Encrypted OpenAI credential

To use encrypted local storage, load a persistent 32-byte base64url key as `SDLC_CREDENTIAL_KEY` from your secret manager. Keep this key separate from your database and backups. Save a provider credential using standard input.

```bash
read -rsp 'OpenAI API key: ' sdlc_provider_secret
printf '\n'
printf '%s' "$sdlc_provider_secret" | node platform/configure-provider.mjs set openai
unset sdlc_provider_secret
node platform/main.mjs
```

The owner token is still required. If `OPENAI_API_KEY` is set, the server uses it directly. To remove an encrypted provider credential, run `node platform/configure-provider.mjs delete openai` with the vault key set, then restart the service. Database encryption for project ideas and plan content is outside the credential vault.

## Local organization and incident APIs

The authenticated **Organization** panel creates project records, appends decisions, drafts and publishes roles, selects an earlier published version, and manages employee records. Role versions describe staffing requirements. Worker permissions and execution are governed separately. Offboarding preserves employee history and ends current profile assignments.

- `GET /api/intakes/:id/attempts` returns retry and checkpoint timestamps.
- `GET /api/intake-budget` returns the estimated allowance and recorded token counts.
- `GET /api/incidents` lists incidents derived from failed, retried, suspended, or expired attempts. `POST /api/incidents/:id/acknowledge` and `/resolve` record owner actions. Closing an incident does not change the task's state.
- `GET /api/projects` and `POST /api/projects` list or create project records. `PATCH /api/projects/:id` and `POST /api/projects/:id/archive` accept the current `revision`. `GET` and `POST /api/projects/:id/decisions` read or append decision records.
- `GET /api/roles` lists roles. `POST /api/roles/:id/draft`, `/publish`, and `/rollback` require the current `revision`. A new role uses revision 0. Publication and rollback select a version.
- `GET /api/employees` and `POST /api/employees` list or create records. Hiring requires an active `roleId` and `roleVersion`. Profile edits and offboarding require the employee's current `version`.

Intake submissions can include a `sources` array of up to eight `{title, url}` objects. Public HTTPS references are owner-supplied metadata. The planner does not fetch or independently verify them.

## Back up and recover the local database

Run `node platform/backup-platform.mjs /path/to/new-snapshot.sqlite` with the same `SDLC_DATABASE` setting. The command takes a consistent online snapshot, checks SQLite integrity, and publishes it with owner-only file permissions on POSIX systems. It requires a new filename in an existing directory on a filesystem supporting hard links.

For recovery, keep the live database and backup intact. Copy the verified snapshot to a new working file, then start the service with `SDLC_DATABASE` pointing there. Load the corresponding vault key separately if the snapshot includes encrypted credentials. Start without a provider key to inspect recovered tasks before resuming paid work. A backup includes project and intake content, so restrict access to it.

## Project work items

With a project selected in **Organization**, use **Project work items** to create epics, stories, tasks or bugs. Set priorities, choose an allowed parent, document acceptance criteria, and move items through the supported states. The database records each accepted change.

The owner API is `/api/projects/:id/work-items`. List or create at that path. Read and patch a specific item at `/api/projects/:id/work-items/:itemId`, post `{revision,state}` to its `/state` endpoint, or read its `/history`. Work items do not launch developer processes.

## Prepare a local task worktree

Set `SDLC_TRUSTED_REPOSITORY` to the absolute canonical path of a trusted local Git repository. Set `SDLC_WORKTREE_ROOT` to a separate existing, owner-controlled directory. Then run:

```sh
node platform/task-worktree.mjs create <task-uuid> <full-commit-sha>
node platform/task-worktree.mjs remove <task-uuid>
```

Provisioning uses a unique task branch from the exact commit. Stop all writers before removal. Cleanup refuses tracked, untracked, and ignored changes and retains the branch for evidence. Worktrees separate files and branches. They share the host's process and credential boundaries.

## Check CI evidence for an exact revision

Run `node platform/verify-revision.mjs --policy /path/to/trusted-policy.json --revision <full-commit-sha> --run <run-id>`. The owner-controlled policy pins `owner`, `repository`, `repositoryId`, `workflowId`, `workflowPath`, `workflowBlobSha`, and `requiredJobs`. Use an optional `SDLC_GITHUB_READ_TOKEN` for authorized private reads. The command exits successfully only for a passing push run of the pinned workflow and required jobs at that SHA. Reviewers and release tooling still own their separate approval decisions.

### Assign project work

When hiring an employee, choose an initial project or use the employee's project membership controls to add one later. A work item can be assigned or reassigned to an active or probationary member of its own project. Remove an assignment by selecting **Unassigned**. An offboarded employee or a former project member remains visible in assignment history and is unavailable for new assignments.

To change an assignee over the API, send `{revision, assignedEmployeeId}` to the work item's `PATCH` endpoint. Use `null` to clear the assignment. Changes use the same revision check as other work-item edits.

### Bring a completed intake plan into a project

Open a completed plan, expand **Add plan backlog to project**, and explicitly select a destination project. The import creates stories from the plan backlog and copies descriptions and acceptance criteria. The server records the source intake and resulting story IDs. Repeating the import into the same project returns the existing receipt.

The owner API accepts `POST /api/projects/:id/work-items/import-intake` with `{intakeId}`. Only completed intakes owned by the same tenant can be imported. The source plan remains available with the original intake.

### Set work item prerequisites

Use a work item's **Prerequisites** controls to add or remove other items in the same project. Cycles and cross-project dependencies are rejected. Moving an item to **In progress** or **Done** requires completed prerequisites. These checks apply to manual project status changes.

To replace the prerequisite list over the API, send `{revision, dependsOn}` to the work item's `PATCH` endpoint. Send an empty array to clear it.

## Project planning, conversations, and activity

Select a project in **Organization**. **Sprints and roadmap** supports dated sprints, sprint work membership, a board grouped by work-item state, and milestone progress. Creation, membership changes, and status changes are owner actions saved with revision checks. Work can carry over into more than one sprint.

**Project conversations** stores owner messages. Convert a message into a work item by confirming its title and an eligible project member. The creation and source link commit together. Repeat conversion is refused. The conversation preserves the original assignee even after later reassignment. This local conversation flow provides owner-authored messages and task creation. Employee replies and external messaging remain separate work.

**Project activity** shows revisioned work changes, assignment changes, and decision records. It excludes free-form content from the feed. Use **Older events** for additional pages.

- `/api/projects/:id/sprints` and `/milestones` support list and create. Patch a specific record with its current revision.
- `/api/projects/:id/chat/threads` and `/threads/:threadId/messages` support list and create. Post to `/threads/:threadId/messages/:messageId/work-item` to create and assign work.
- `GET /api/projects/:id/activity` accepts bounded `limit` and project-scoped `cursor`.

## Version Markdown skills

Use **Skill drafts** to save a Markdown version, read its source preview, validate it, and publish it. Publication requires a passing static result for the exact draft. Restoring a prior published version creates a new history event. The Markdown and static validator do not grant tool permissions. The registry provides source storage and publication history for the local owner.

- List with `GET /api/skills` and retrieve the exact source with `GET /api/skills/:id/versions/:version`.
- Import Markdown with `POST /api/skills/:id/draft` using `{revision,content}`. New IDs start at revision 0.
- Post `{revision,version}` to `/evaluate`, `/publish`, and `/rollback` for that skill. `GET /history` returns the recorded actions and validation outcomes.

## Record a developer handoff and manual acceptance

Set `SDLC_QUALITY_PROJECT_ID` to the project's ID and `SDLC_QUALITY_POLICY_FILE` to the owner-controlled JSON policy described in **Check CI evidence for an exact revision**. Configure the optional read token server-side for private GitHub repositories. Start or restart the service with both settings.

In a work item, open **Developer CI handoff**, enter the exact commit SHA and GitHub Actions push run ID, and verify the evidence. The handoff stores the required jobs, workflow definition identity, run attempt and commit against the current work-item revision. Later edits and project archival make the stored handoff stale.

Open **Manual QA and UAT evidence** inside a verified handoff to submit the outcome of each acceptance criterion. UAT requires a passing manual QA record for the same revision and commit, plus an explicit outcome and notes. The journal identifies these as owner attestations. They do not represent a browser, autonomous test, or deployment executed by the platform.

- `GET /api/projects/:id/work-items/:itemId/handoff` returns the latest receipt. POST accepts `{expectedRevision,commitSha,runId}` and independently checks the configured workflow and required jobs.
- `GET` or `POST /api/projects/:id/work-items/:itemId/acceptance/qa` and `/acceptance/uat` read or write the manual record. QA uses `criteriaResults` with zero-based criterion indices and `passed` or `failed` outcomes. Records are immutable for one revision. A revised work item needs renewed CI verification and acceptance.

In each work item, open **Pinned skills** to pin a currently published version. Publishing or restoring a different version leaves existing work pinned. Owners can explicitly replace or clear a pin. Work-item history records the selected versions, and a pin change advances the work-item revision. The API accepts `{revision, skillVersions: [{id,version}]}` on the work-item PATCH route.
