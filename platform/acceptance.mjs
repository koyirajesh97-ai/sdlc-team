import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

const shaPattern = /^[a-f0-9]{40}$/;
const isRevision = (value) => Number.isSafeInteger(value) && value > 0;

export class AcceptanceConflictError extends Error {}
export class AcceptanceNotFoundError extends Error {}

function identifier(value, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError('Invalid acceptance identifier.');
  }
  return value;
}

function stageOf(stage) {
  if (stage !== 'qa' && stage !== 'uat') throw new TypeError('Choose QA or UAT.');
  return stage;
}

function outcomeOf(outcome) {
  if (outcome !== 'passed' && outcome !== 'failed') throw new TypeError('Choose passed or failed.');
  return outcome;
}

function notesOf(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new TypeError(required ? 'Provide manual UAT notes.' : 'Invalid acceptance notes.');
  }
  return value.trim();
}

function criteriaOf(criteria, submitted) {
  if (!criteria.length || submitted.length !== criteria.length) {
    throw new AcceptanceConflictError('Record an outcome for every acceptance criterion.');
  }
  const indexed = Array.from(submitted, (entry) => {
    const index = entry?.criterionIndex;
    if (!Number.isInteger(index) || index < 0 || index >= criteria.length) {
      throw new TypeError('Invalid acceptance criterion index.');
    }
    return {
      criterionIndex: index,
      criterion: criteria[index],
      outcome: outcomeOf(entry.outcome),
      notes: notesOf(entry.notes ?? '', 2000),
    };
  }).sort((a, b) => a.criterionIndex - b.criterionIndex);
  if (indexed.some(({ criterionIndex }, index) => criterionIndex !== index)) {
    throw new AcceptanceConflictError('Record one outcome per acceptance criterion.');
  }
  return indexed;
}

function mapRecord(row) {
  return row ? {
    ...row,
    criteriaResults: JSON.parse(row.criteriaResults),
    attestation: 'owner_manual',
  } : null;
}

/**
 * Record manual owner attestations. The authenticated caller establishes owner
 * authority. A passed manual result is evidence supplied by that owner and has
 * no authority to execute tests, integrate code, or release software.
 */
export class AcceptanceRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS manual_acceptance_results (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          work_item_id TEXT NOT NULL,
          work_item_revision INTEGER NOT NULL CHECK (work_item_revision > 0),
          stage TEXT NOT NULL CHECK (stage IN ('qa', 'uat')),
          outcome TEXT NOT NULL CHECK (outcome IN ('passed', 'failed')),
          criteria_results TEXT NOT NULL,
          notes TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, work_item_id, work_item_revision, stage),
          FOREIGN KEY (tenant, project_id, work_item_id, work_item_revision)
            REFERENCES developer_handoffs(tenant, project_id, work_item_id, work_item_revision)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS manual_acceptance_by_stage
          ON manual_acceptance_results(tenant, project_id, work_item_id, stage, work_item_revision DESC);
        CREATE TRIGGER IF NOT EXISTS manual_acceptance_no_update BEFORE UPDATE ON manual_acceptance_results
          BEGIN SELECT RAISE(ABORT, 'Manual acceptance results are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS manual_acceptance_no_delete BEFORE DELETE ON manual_acceptance_results
          BEGIN SELECT RAISE(ABORT, 'Manual acceptance results are immutable.'); END;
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

  get(tenant, projectId, workItemId, stage, { workItemRevision = null } = {}) {
    if (workItemRevision !== null && !isRevision(workItemRevision)) throw new TypeError('Invalid work item revision.');
    const row = this.#db.prepare(`
      SELECT r.project_id AS projectId, r.work_item_id AS workItemId, r.work_item_revision AS workItemRevision,
        h.commit_sha AS commitSha, h.run_id AS runId, r.stage, r.outcome, r.criteria_results AS criteriaResults,
        r.notes, r.created_at AS createdAt,
        CASE WHEN p.archived_at IS NULL AND i.revision = r.work_item_revision
          THEN 'current' ELSE 'stale' END AS status
      FROM manual_acceptance_results AS r
      JOIN developer_handoffs AS h USING (tenant, project_id, work_item_id, work_item_revision)
      JOIN project_work_items AS i ON i.tenant = r.tenant AND i.project_id = r.project_id AND i.id = r.work_item_id
      JOIN projects AS p ON p.tenant = r.tenant AND p.id = r.project_id
      WHERE r.tenant = ? AND r.project_id = ? AND r.work_item_id = ? AND r.stage = ?
        AND (? IS NULL OR r.work_item_revision = ?)
      ORDER BY r.work_item_revision DESC LIMIT 1
    `).get(identifier(tenant, 200), identifier(projectId), identifier(workItemId), stageOf(stage),
      workItemRevision, workItemRevision);
    return mapRecord(row);
  }

  create(tenant, projectId, workItemId, stage, input = {}) {
    identifier(tenant, 200);
    identifier(projectId);
    identifier(workItemId);
    stageOf(stage);
    const { expectedRevision, commitSha, outcome, criteriaResults, notes = '' } = input ?? {};
    if (!isRevision(expectedRevision) || typeof commitSha !== 'string' || !shaPattern.test(commitSha)) {
      throw new TypeError('Provide the current work item revision and full verified commit SHA.');
    }
    const overall = outcome === undefined && stage === 'qa' ? null : outcomeOf(outcome);
    const details = notesOf(notes, 4000, stage === 'uat');
    const hasCriteria = stage === 'qa' || criteriaResults !== undefined;
    if (hasCriteria && (!Array.isArray(criteriaResults) || criteriaResults.length > 20)) {
      throw new TypeError('Provide the criterion outcomes.');
    }

    return this.#write(() => {
      const current = this.#db.prepare(`
        SELECT i.revision, i.acceptance_criteria AS criteria, p.archived_at AS archivedAt,
          h.commit_sha AS commitSha
        FROM project_work_items AS i
        JOIN projects AS p ON p.tenant = i.tenant AND p.id = i.project_id
        LEFT JOIN developer_handoffs AS h ON h.tenant = i.tenant AND h.project_id = i.project_id
          AND h.work_item_id = i.id AND h.work_item_revision = i.revision
        WHERE i.tenant = ? AND i.project_id = ? AND i.id = ?
      `).get(tenant, projectId, workItemId);
      if (!current) throw new AcceptanceNotFoundError('Work item not found.');
      if (current.archivedAt !== null) throw new AcceptanceConflictError('The project is archived.');
      if (current.revision !== expectedRevision) throw new AcceptanceConflictError('The work item revision changed.');
      if (current.commitSha !== commitSha) {
        throw new AcceptanceConflictError('A verified developer handoff for this commit and work item revision is required.');
      }
      const recorded = hasCriteria ? criteriaOf(JSON.parse(current.criteria), criteriaResults) : [];
      const derived = hasCriteria ? (recorded.some((item) => item.outcome === 'failed') ? 'failed' : 'passed') : null;
      if (overall && derived && overall !== derived) {
        throw new AcceptanceConflictError('The overall outcome disagrees with the criterion outcomes.');
      }
      const finalOutcome = overall ?? derived;
      const scope = { workItemRevision: expectedRevision };
      if (stage === 'uat' && this.get(tenant, projectId, workItemId, 'qa', scope)?.outcome !== 'passed') {
        throw new AcceptanceConflictError('Passing manual QA for this work item revision and commit is required.');
      }
      const existing = this.get(tenant, projectId, workItemId, stage, scope);
      if (existing) {
        if (existing.outcome !== finalOutcome || existing.notes !== details ||
            !isDeepStrictEqual(existing.criteriaResults, recorded)) {
          throw new AcceptanceConflictError('A manual result for this stage and work item revision already exists.');
        }
        return existing;
      }

      this.#db.prepare(`
        INSERT INTO manual_acceptance_results (
          tenant, project_id, work_item_id, work_item_revision, stage, outcome, criteria_results, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(tenant, projectId, workItemId, expectedRevision, stage, finalOutcome, JSON.stringify(recorded), details, this.#clock());
      return this.get(tenant, projectId, workItemId, stage, scope);
    });
  }

  close() {
    this.#db.close();
  }
}
