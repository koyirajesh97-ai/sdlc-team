import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

const taskColumns = `
  id, kind, input, output, error, status, attempt,
  max_attempts AS maxAttempts, lease_token AS leaseToken,
  lease_expires_at AS leaseExpiresAt, available_at AS availableAt,
  created_at AS createdAt, updated_at AS updatedAt
`;

function validateText(value, name, max = 200) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new TypeError(`Invalid ${name}`);
  }
}

function validateInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`Invalid ${name}`);
  }
}

function encode(value, name) {
  const encoded = JSON.stringify(value);
  if (encoded === undefined || Buffer.byteLength(encoded) > 1_000_000) {
    throw new TypeError(`Invalid ${name}`);
  }
  return encoded;
}

export class TaskConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TaskConflictError';
  }
}

export class TaskStore {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS tasks (
          tenant TEXT NOT NULL,
          id TEXT NOT NULL,
          kind TEXT NOT NULL,
          input TEXT NOT NULL,
          output TEXT,
          error TEXT,
          status TEXT NOT NULL CHECK (
            status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'paused')
          ),
          attempt INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL,
          available_at INTEGER NOT NULL,
          lease_token TEXT,
          lease_expires_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          idempotency_key TEXT,
          PRIMARY KEY (tenant, id),
          UNIQUE (tenant, idempotency_key)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS tasks_queue ON tasks(tenant, status, available_at, created_at, id);
        CREATE INDEX IF NOT EXISTS tasks_lease ON tasks(tenant, status, lease_expires_at);
        CREATE INDEX IF NOT EXISTS tasks_recent ON tasks(tenant, created_at DESC, id DESC);
        CREATE TABLE IF NOT EXISTS task_dependencies (
          tenant TEXT NOT NULL,
          task TEXT NOT NULL,
          dependency TEXT NOT NULL,
          PRIMARY KEY (tenant, task, dependency),
          FOREIGN KEY (tenant, task) REFERENCES tasks(tenant, id),
          FOREIGN KEY (tenant, dependency) REFERENCES tasks(tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS task_dependents ON task_dependencies(tenant, dependency);
      `);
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

  #map(tenant, row) {
    if (!row) return null;
    const dependsOn = this.#db.prepare(`
      SELECT dependency FROM task_dependencies WHERE tenant = ? AND task = ? ORDER BY dependency
    `).all(tenant, row.id).map(({ dependency }) => dependency);
    return { ...row, input: JSON.parse(row.input), output: JSON.parse(row.output), dependsOn };
  }

  create(tenant, { kind, input, idempotencyKey = null, dependsOn = [], maxAttempts = 3 }) {
    validateText(tenant, 'tenant');
    validateText(kind, 'kind');
    if (idempotencyKey !== null) validateText(idempotencyKey, 'idempotency key');
    validateInteger(maxAttempts, 'maximum attempts', 1, 10);
    if (!Array.isArray(dependsOn) || dependsOn.length > 100) {
      throw new TypeError('Invalid dependencies');
    }
    for (const id of dependsOn) validateText(id, 'dependency');
    const dependencies = [...new Set(dependsOn)].sort();
    const encoded = encode(input, 'input');

    return this.#write(() => {
      if (idempotencyKey !== null) {
        const row = this.#db.prepare(`
          SELECT ${taskColumns} FROM tasks WHERE tenant = ? AND idempotency_key = ?
        `).get(tenant, idempotencyKey);
        if (row) {
          const existing = this.#map(tenant, row);
          if (existing.kind !== kind || existing.maxAttempts !== maxAttempts ||
              !isDeepStrictEqual(existing.input, JSON.parse(encoded)) ||
              !isDeepStrictEqual(existing.dependsOn, dependencies)) {
            throw new TaskConflictError('Idempotency key already used for a different request');
          }
          return existing;
        }
      }

      const id = randomUUID();
      const now = this.#clock();
      this.#db.prepare(`
        INSERT INTO tasks (tenant, id, kind, input, status, max_attempts, available_at,
                           created_at, updated_at, idempotency_key)
        VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)
      `).run(tenant, id, kind, encoded, maxAttempts, now, now, now, idempotencyKey);
      const find = this.#db.prepare('SELECT status FROM tasks WHERE tenant = ? AND id = ?');
      const link = this.#db.prepare('INSERT INTO task_dependencies VALUES (?, ?, ?)');
      let blocked = false;
      for (const dependency of dependencies) {
        const parent = find.get(tenant, dependency);
        if (!parent) throw new TaskConflictError('Unknown task dependency');
        blocked ||= parent.status === 'failed' || parent.status === 'cancelled';
        link.run(tenant, id, dependency);
      }
      if (blocked) this.#cancelDependents(tenant, id, now);
      return this.get(tenant, id);
    });
  }

  get(tenant, id) {
    validateText(tenant, 'tenant');
    validateText(id, 'task ID');
    const row = this.#db.prepare(`SELECT ${taskColumns} FROM tasks WHERE tenant = ? AND id = ?`)
      .get(tenant, id);
    return this.#map(tenant, row);
  }

  list(tenant, { limit = 100 } = {}) {
    validateText(tenant, 'tenant');
    validateInteger(limit, 'limit', 1, 500);
    return this.#db.prepare(`
      SELECT ${taskColumns} FROM tasks WHERE tenant = ? ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(tenant, limit).map(row => this.#map(tenant, row));
  }

  #cancelDependents(tenant, root, now) {
    this.#db.prepare(`
      WITH RECURSIVE blocked(id) AS (
        SELECT ?
        UNION
        SELECT d.task FROM task_dependencies d JOIN blocked b ON d.dependency = b.id
        WHERE d.tenant = ?
      )
      UPDATE tasks SET status = 'cancelled', error = 'A dependency did not succeed', updated_at = ?
      WHERE tenant = ? AND id IN (SELECT id FROM blocked) AND status IN ('queued', 'paused')
    `).run(root, tenant, now, tenant);
  }

  claim(tenant, { leaseMs = 30_000, kind = null } = {}) {
    validateText(tenant, 'tenant');
    validateInteger(leaseMs, 'lease duration', 1, 3_600_000);
    if (kind !== null) validateText(kind, 'kind');

    return this.#write(() => {
      const now = this.#clock();
      const recovered = this.#db.prepare(`
        UPDATE tasks
        SET status = CASE WHEN attempt >= max_attempts THEN 'failed' ELSE 'queued' END,
            error = 'Worker lease expired', available_at = ?, updated_at = ?,
            lease_token = NULL, lease_expires_at = NULL
        WHERE tenant = ? AND status = 'running' AND lease_expires_at <= ?
        RETURNING id, status
      `).all(now, now, tenant, now);
      for (const task of recovered) {
        if (task.status === 'failed') this.#cancelDependents(tenant, task.id, now);
      }

      const next = this.#db.prepare(`
        SELECT t.id FROM tasks t
        WHERE t.tenant = ? AND t.status = 'queued' AND t.available_at <= ?
          AND (? IS NULL OR t.kind = ?)
          AND NOT EXISTS (
            SELECT 1 FROM task_dependencies d
            JOIN tasks p ON p.tenant = d.tenant AND p.id = d.dependency
            WHERE d.tenant = t.tenant AND d.task = t.id AND p.status <> 'succeeded'
          )
        ORDER BY t.available_at, t.created_at, t.id LIMIT 1
      `).get(tenant, now, kind, kind);
      if (!next) return null;

      this.#db.prepare(`
        UPDATE tasks SET status = 'running', attempt = attempt + 1, lease_token = ?,
                         lease_expires_at = ?, updated_at = ?
        WHERE tenant = ? AND id = ?
      `).run(randomUUID(), now + leaseMs, now, tenant, next.id);
      return this.get(tenant, next.id);
    });
  }

  heartbeat(tenant, id, leaseToken, leaseMs = 30_000) {
    validateText(tenant, 'tenant');
    validateText(id, 'task ID');
    validateText(leaseToken, 'lease token');
    validateInteger(leaseMs, 'lease duration', 1, 3_600_000);
    return this.#write(() => {
      const now = this.#clock();
      return Boolean(this.#db.prepare(`
        UPDATE tasks SET lease_expires_at = MAX(lease_expires_at, ?), updated_at = ?
        WHERE tenant = ? AND id = ? AND status = 'running' AND lease_token = ?
          AND lease_expires_at > ?
      `).run(now + leaseMs, now, tenant, id, leaseToken, now).changes);
    });
  }

  complete(tenant, id, leaseToken, output) {
    return this.#finish(tenant, id, leaseToken, { output: encode(output, 'output') });
  }

  fail(tenant, id, leaseToken, error, { retryable = true } = {}) {
    validateText(error, 'error', 1_000);
    return this.#finish(tenant, id, leaseToken, { error, retryable });
  }

  #finish(tenant, id, leaseToken, { output = null, error = null, retryable = false }) {
    validateText(tenant, 'tenant');
    validateText(id, 'task ID');
    validateText(leaseToken, 'lease token');
    return this.#write(() => {
      const now = this.#clock();
      const row = this.#db.prepare(`
        SELECT attempt, max_attempts FROM tasks
        WHERE tenant = ? AND id = ? AND status = 'running' AND lease_token = ?
          AND lease_expires_at > ?
      `).get(tenant, id, leaseToken, now);
      if (!row) return null;
      const retry = error !== null && retryable && row.attempt < row.max_attempts;
      const status = retry ? 'queued' : error === null ? 'succeeded' : 'failed';
      const delay = retry ? Math.min(60_000, 1000 * 2 ** (row.attempt - 1)) : 0;
      this.#db.prepare(`
        UPDATE tasks SET status = ?, output = ?, error = ?, available_at = ?, updated_at = ?,
                         lease_token = NULL, lease_expires_at = NULL
        WHERE tenant = ? AND id = ?
      `).run(status, output, error, now + delay, now, tenant, id);
      if (status === 'failed') this.#cancelDependents(tenant, id, now);
      return this.get(tenant, id);
    });
  }

  pause(tenant, id) {
    return this.#changeState(tenant, id, 'paused', 'queued');
  }

  resume(tenant, id) {
    return this.#changeState(tenant, id, 'queued', 'paused');
  }

  cancel(tenant, id) {
    return this.#changeState(tenant, id, 'cancelled', 'queued', 'paused', 'running');
  }

  #changeState(tenant, id, status, ...allowed) {
    validateText(tenant, 'tenant');
    validateText(id, 'task ID');
    return this.#write(() => {
      const now = this.#clock();
      const placeholders = allowed.map(() => '?').join(', ');
      const result = this.#db.prepare(`
        UPDATE tasks SET status = ?, updated_at = ?, lease_token = NULL, lease_expires_at = NULL
        WHERE tenant = ? AND id = ? AND status IN (${placeholders})
      `).run(status, now, tenant, id, ...allowed);
      if (!result.changes) return null;
      if (status === 'cancelled') this.#cancelDependents(tenant, id, now);
      return this.get(tenant, id);
    });
  }

  close() {
    this.#db.close();
  }
}
