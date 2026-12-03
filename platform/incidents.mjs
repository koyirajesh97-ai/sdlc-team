import { DatabaseSync } from 'node:sqlite';
import { INTAKE_KIND } from './intake.mjs';

const incidentsQuery = `
  SELECT a.task || '--' || a.attempt AS id, a.task AS taskId, a.attempt,
         a.outcome, a.error AS message, a.finished_at AS occurredAt,
         COALESCE(n.status, 'open') AS status,
         n.acknowledged_at AS acknowledgedAt, n.resolved_at AS resolvedAt
  FROM task_attempts a
  JOIN tasks t ON t.tenant = a.tenant AND t.id = a.task
  LEFT JOIN incident_owner_actions n
    ON n.tenant = a.tenant AND n.task = a.task AND n.attempt = a.attempt
  WHERE a.tenant = ? AND t.kind = ?
    AND a.outcome IN ('retry', 'failed', 'expired', 'suspended')
`;

export class IncidentStore {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS incident_owner_actions (
          tenant TEXT NOT NULL,
          task TEXT NOT NULL,
          attempt INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('acknowledged', 'resolved')),
          acknowledged_at INTEGER NOT NULL,
          resolved_at INTEGER,
          PRIMARY KEY (tenant, task, attempt),
          FOREIGN KEY (tenant, task, attempt) REFERENCES task_attempts(tenant, task, attempt)
        ) STRICT;
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  list(tenant) {
    return this.#db.prepare(`
      ${incidentsQuery}
      ORDER BY CASE COALESCE(n.status, 'open') WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
               a.finished_at DESC, a.task, a.attempt DESC
      LIMIT 100
    `).all(tenant, INTAKE_KIND);
  }

  countOpen(tenant) {
    return this.#db.prepare(`
      SELECT COUNT(*) AS total FROM (${incidentsQuery}) WHERE status = 'open'
    `).get(tenant, INTAKE_KIND).total;
  }

  transition(tenant, id, action) {
    const match = /^([a-f0-9-]{36})--([1-9][0-9]{0,14})$/.exec(id);
    if (!match || !['acknowledge', 'resolve'].includes(action)) return null;

    const [, taskId, number] = match;
    const attempt = Number(number);
    const select = this.#db.prepare(`${incidentsQuery} AND a.task = ? AND a.attempt = ?`);
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const before = select.get(tenant, INTAKE_KIND, taskId, attempt);
      const now = this.#clock();
      let incident = null;
      if (action === 'acknowledge' && before?.status === 'open') {
        this.#db.prepare(`
          INSERT INTO incident_owner_actions (tenant, task, attempt, status, acknowledged_at)
          VALUES (?, ?, ?, 'acknowledged', ?)
        `).run(tenant, taskId, attempt, now);
        incident = select.get(tenant, INTAKE_KIND, taskId, attempt);
      }
      if (action === 'resolve' && before?.status === 'acknowledged') {
        this.#db.prepare(`
          UPDATE incident_owner_actions SET status = 'resolved', resolved_at = ?
          WHERE tenant = ? AND task = ? AND attempt = ?
        `).run(now, tenant, taskId, attempt);
        incident = select.get(tenant, INTAKE_KIND, taskId, attempt);
      }
      this.#db.exec('COMMIT');
      return incident;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
