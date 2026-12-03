import { DatabaseSync } from 'node:sqlite';
import { verifyDeveloperEvidence } from './quality.mjs';

const SHA = /^[a-f0-9]{40}$/;
const positiveId = (value) => Number.isSafeInteger(value) && value > 0;

export class HandoffConflictError extends Error {}
export class HandoffNotFoundError extends Error {}
export class HandoffVerificationError extends Error {}

function identifier(value, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError('Invalid handoff identifier.');
  }
  return value;
}

function evidenceReceipt(evidence, { policy, commitSha, runId }) {
  if (evidence?.passed !== true || evidence.revision !== commitSha || evidence.runId !== runId ||
      evidence.repositoryId !== policy.repositoryId || evidence.workflowId !== policy.workflowId ||
      evidence.workflowBlobSha !== policy.workflowBlobSha || !positiveId(evidence.attempt) ||
      typeof evidence.verifiedAt !== 'string' || !Number.isFinite(Date.parse(evidence.verifiedAt)) ||
      !Array.isArray(evidence.jobs) || !Array.isArray(policy.requiredJobs) || policy.requiredJobs.length === 0 ||
      evidence.jobs.length !== policy.requiredJobs.length) {
    throw new HandoffVerificationError('Required CI evidence did not verify for this commit and run.');
  }
  const jobs = evidence.jobs.map((job, index) => {
    const started = typeof job?.startedAt === 'string' ? Date.parse(job.startedAt) : NaN;
    const completed = typeof job?.completedAt === 'string' ? Date.parse(job.completedAt) : NaN;
    if (!positiveId(job?.id) || job.name !== policy.requiredJobs[index] ||
        !Number.isFinite(started) || !Number.isFinite(completed) || completed < started) {
      throw new HandoffVerificationError('Required CI job evidence was inconsistent.');
    }
    return {
      id: job.id,
      name: job.name,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
      url: `https://github.com/${policy.owner}/${policy.repository}/actions/runs/${runId}/job/${job.id}`,
    };
  });
  if (new Set(jobs.map(({ id }) => id)).size !== jobs.length) {
    throw new HandoffVerificationError('Required CI job evidence was inconsistent.');
  }
  return {
    repositoryId: evidence.repositoryId,
    workflowId: evidence.workflowId,
    workflowBlobSha: evidence.workflowBlobSha,
    attempt: evidence.attempt,
    verifiedAt: evidence.verifiedAt,
    jobs,
  };
}

export class DeveloperHandoffs {
  #db;
  #policyForProject;
  #verify;
  #clock;

  constructor(databasePath, { policyForProject = () => null, verify = verifyDeveloperEvidence, clock = Date.now } = {}) {
    if (typeof policyForProject !== 'function' || typeof verify !== 'function' || typeof clock !== 'function') {
      throw new TypeError('Invalid handoff verification configuration.');
    }
    this.#policyForProject = policyForProject;
    this.#verify = verify;
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS developer_handoffs (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          work_item_id TEXT NOT NULL,
          work_item_revision INTEGER NOT NULL CHECK (work_item_revision > 0),
          commit_sha TEXT NOT NULL,
          run_id INTEGER NOT NULL CHECK (run_id > 0),
          evidence TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, work_item_id, work_item_revision),
          FOREIGN KEY (tenant, project_id, work_item_id) REFERENCES project_work_items (tenant, project_id, id)
        ) STRICT;
        CREATE TRIGGER IF NOT EXISTS developer_handoffs_no_update BEFORE UPDATE ON developer_handoffs
          BEGIN SELECT RAISE(ABORT, 'Developer handoffs are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS developer_handoffs_no_delete BEFORE DELETE ON developer_handoffs
          BEGIN SELECT RAISE(ABORT, 'Developer handoffs are immutable.'); END;
      `));
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #write(callback) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #checkCurrent(tenant, projectId, workItemId, expectedRevision, commitSha, runId) {
    const row = this.#db.prepare(`
      SELECT item.revision, project.archived_at AS archivedAt,
        handoff.commit_sha AS commitSha, handoff.run_id AS runId
      FROM project_work_items AS item
      JOIN projects AS project ON project.tenant = item.tenant AND project.id = item.project_id
      LEFT JOIN developer_handoffs AS handoff ON handoff.tenant = item.tenant AND handoff.project_id = item.project_id
        AND handoff.work_item_id = item.id AND handoff.work_item_revision = item.revision
      WHERE item.tenant = ? AND item.project_id = ? AND item.id = ?
    `).get(tenant, projectId, workItemId);
    if (!row) throw new HandoffNotFoundError('Work item not found.');
    if (row.archivedAt !== null) throw new HandoffConflictError('The project is archived.');
    if (row.revision !== expectedRevision) throw new HandoffConflictError('The work item revision changed.');
    if (row.commitSha === null) return null;
    if (row.commitSha !== commitSha || row.runId !== runId) {
      throw new HandoffConflictError('This work item revision already has a handoff for different CI evidence.');
    }
    const existing = this.get(tenant, projectId, workItemId);
    if (existing?.status !== 'ready' || existing.workItemRevision !== expectedRevision) {
      throw new HandoffConflictError('The work item revision changed.');
    }
    return existing;
  }

  get(tenant, projectId, workItemId) {
    const row = this.#db.prepare(`
      SELECT h.project_id AS projectId, h.work_item_id AS workItemId, h.work_item_revision AS workItemRevision,
        h.commit_sha AS commitSha, h.run_id AS runId, h.evidence, h.created_at AS createdAt,
        CASE WHEN p.archived_at IS NULL AND item.revision = h.work_item_revision
          THEN 'ready' ELSE 'stale' END AS status
      FROM developer_handoffs AS h
      JOIN project_work_items AS item ON item.tenant = h.tenant AND item.project_id = h.project_id AND item.id = h.work_item_id
      JOIN projects AS p ON p.tenant = h.tenant AND p.id = h.project_id
      WHERE h.tenant = ? AND h.project_id = ? AND h.work_item_id = ?
      ORDER BY h.work_item_revision DESC LIMIT 1
    `).get(identifier(tenant, 200), identifier(projectId), identifier(workItemId));
    return row ? { ...row, evidence: JSON.parse(row.evidence) } : null;
  }

  async create(tenant, projectId, workItemId, input) {
    identifier(tenant, 200);
    identifier(projectId);
    identifier(workItemId);
    const { expectedRevision, commitSha, runId } = input ?? {};
    if (!positiveId(expectedRevision) || typeof commitSha !== 'string' || !SHA.test(commitSha) || !positiveId(runId)) {
      throw new TypeError('Provide a work item revision, full commit SHA and numeric GitHub Actions run ID.');
    }
    const existing = this.#checkCurrent(tenant, projectId, workItemId, expectedRevision, commitSha, runId);
    if (existing) return existing;

    let evidence;
    let policy;
    try {
      const config = await this.#policyForProject(tenant, projectId);
      if (!config?.policy) throw new HandoffVerificationError('CI verification is unavailable for this project.');
      policy = structuredClone(config.policy);
      evidence = await this.#verify({ revision: commitSha, runId, policy, token: config.token });
    } catch {
      throw new HandoffVerificationError('CI verification is unavailable for this project.');
    }
    const receipt = evidenceReceipt(evidence, { policy, commitSha, runId });

    return this.#write(() => {
      const saved = this.#checkCurrent(tenant, projectId, workItemId, expectedRevision, commitSha, runId);
      if (saved) return saved;
      this.#db.prepare(`
        INSERT INTO developer_handoffs (
          tenant, project_id, work_item_id, work_item_revision, commit_sha, run_id, evidence, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(tenant, projectId, workItemId, expectedRevision, commitSha, runId, JSON.stringify(receipt), this.#clock());
      return this.get(tenant, projectId, workItemId);
    });
  }

  close() {
    this.#db.close();
  }
}
