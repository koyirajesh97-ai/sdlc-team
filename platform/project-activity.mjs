import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const defaultLimit = 50;
const maximumLimit = 100;
const recordId = /^[A-Za-z0-9_-]{1,128}$/;

function scopeOf(tenant, projectId) {
  return createHash('sha256').update(JSON.stringify([tenant, projectId])).digest('base64url');
}

function cursorOf(row, scope) {
  return Buffer.from(JSON.stringify([scope, row.timestamp, row.rank, row.referenceId, row.revision])).toString('base64url');
}

function cursorPosition(cursor, scope) {
  if (cursor === undefined) {
    return { timestamp: Number.MAX_SAFE_INTEGER, rank: 2, referenceId: '', revision: 0 };
  }
  try {
    if (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,320}$/.test(cursor)) throw new TypeError();
    const encoded = Buffer.from(cursor, 'base64url');
    if (encoded.toString('base64url') !== cursor) throw new TypeError();
    const value = JSON.parse(encoded.toString('utf8'));
    if (!Array.isArray(value) || value.length !== 5) throw new TypeError();
    const [providedScope, timestamp, rank, referenceId, revision] = value;
    if (providedScope !== scope || !Number.isSafeInteger(timestamp) || timestamp < 0
        || (rank !== 0 && rank !== 1) || typeof referenceId !== 'string' || !recordId.test(referenceId)
        || !Number.isSafeInteger(revision) || revision < 1) throw new TypeError();
    return { timestamp, rank, referenceId, revision };
  } catch {
    throw new TypeError('Invalid project activity cursor.');
  }
}

function publicEvent(row) {
  const { referenceId, revision, timestamp, eventType, state, previousState, assignedTo, assignedFrom } = row;
  const event = { referenceId, revision, timestamp, type: eventType };
  if (state !== null) event.state = state;
  if (previousState !== null && state !== previousState) event.previousState = previousState;
  if (assignedTo !== assignedFrom) {
    event.assignment = { fromEmployeeId: assignedFrom, toEmployeeId: assignedTo };
  }
  return event;
}

export class ProjectActivity {
  #db;

  constructor(databasePath) {
    this.#db = new DatabaseSync(databasePath);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE INDEX IF NOT EXISTS activity_work_item_order
          ON project_work_item_events(tenant, project_id, timestamp DESC, item_id DESC, revision DESC);
        CREATE INDEX IF NOT EXISTS activity_decision_order
          ON project_decisions(tenant, project_id, created_at DESC, id DESC, revision DESC);
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  list(tenant, projectId, { limit = defaultLimit, cursor } = {}) {
    if (typeof tenant !== 'string' || !tenant.trim() || tenant.length > 200
        || typeof projectId !== 'string' || !recordId.test(projectId)) {
      throw new TypeError('Invalid project activity scope.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > maximumLimit) {
      throw new TypeError('Use an activity limit of 1–100.');
    }

    const exists = this.#db.prepare('SELECT 1 FROM projects WHERE tenant = ? AND id = ?').get(tenant, projectId);
    if (!exists) return null;
    const scope = scopeOf(tenant, projectId);
    const position = cursorPosition(cursor, scope);
    const rows = this.#db.prepare(`
      WITH work AS (
        SELECT timestamp, 1 AS rank, item_id AS referenceId, revision
        FROM project_work_item_events
        WHERE tenant = :tenant AND project_id = :projectId AND timestamp <= :timestamp
          AND (timestamp, 1, item_id, revision) < (:timestamp, :rank, :referenceId, :revision)
        ORDER BY timestamp DESC, item_id DESC, revision DESC
        LIMIT :fetchLimit
      ), decisions AS (
        SELECT created_at AS timestamp, 0 AS rank, id AS referenceId, revision
        FROM project_decisions
        WHERE tenant = :tenant AND project_id = :projectId AND created_at <= :timestamp
          AND (created_at, 0, id, revision) < (:timestamp, :rank, :referenceId, :revision)
        ORDER BY created_at DESC, id DESC, revision DESC
        LIMIT :fetchLimit
      ), page AS (
        SELECT * FROM work UNION ALL SELECT * FROM decisions
        ORDER BY timestamp DESC, rank DESC, referenceId DESC, revision DESC
        LIMIT :fetchLimit
      )
      SELECT page.*,
        CASE WHEN page.rank = 0 THEN 'decision_recorded' ELSE 'work_item_' || current.type END AS eventType,
        json_extract(current.snapshot, '$.state') AS state,
        json_extract(previous.snapshot, '$.state') AS previousState,
        json_extract(current.snapshot, '$.assignedEmployeeId') AS assignedTo,
        json_extract(previous.snapshot, '$.assignedEmployeeId') AS assignedFrom
      FROM page
      LEFT JOIN project_work_item_events AS current
        ON page.rank = 1 AND current.tenant = :tenant AND current.project_id = :projectId
        AND current.item_id = page.referenceId AND current.revision = page.revision
      LEFT JOIN project_work_item_events AS previous
        ON page.rank = 1 AND previous.tenant = :tenant AND previous.project_id = :projectId
        AND previous.item_id = page.referenceId AND previous.revision = page.revision - 1
      ORDER BY page.timestamp DESC, page.rank DESC, page.referenceId DESC, page.revision DESC
    `).all({ tenant, projectId, ...position, fetchLimit: limit + 1 });

    return {
      events: rows.slice(0, limit).map(publicEvent),
      nextCursor: rows.length > limit ? cursorOf(rows[limit - 1], scope) : null,
    };
  }

  close() {
    this.#db.close();
  }
}
