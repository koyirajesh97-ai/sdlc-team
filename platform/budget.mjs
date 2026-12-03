import { DatabaseSync } from 'node:sqlite';

function positiveInteger(value) {
  if (!/^[1-9][0-9]*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    throw new TypeError('Budget values must be positive integers in microdollars.');
  }
  return Number(value);
}

export class IntakeBudget {
  #db;

  constructor(path) {
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS intake_budget (
          tenant TEXT PRIMARY KEY,
          cap INTEGER NOT NULL,
          per_request INTEGER NOT NULL,
          reserved INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE TABLE IF NOT EXISTS intake_reservations (
          tenant TEXT NOT NULL,
          task TEXT NOT NULL,
          attempt INTEGER NOT NULL,
          amount INTEGER NOT NULL,
          PRIMARY KEY (tenant, task, attempt)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS intake_token_usage (
          tenant TEXT NOT NULL,
          task TEXT NOT NULL,
          attempt INTEGER NOT NULL,
          input_tokens INTEGER NOT NULL,
          output_tokens INTEGER NOT NULL,
          PRIMARY KEY (tenant, task, attempt)
        ) STRICT;
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  configure(tenant, cap, perRequest) {
    this.#db.prepare(`
      INSERT INTO intake_budget (tenant, cap, per_request) VALUES (?, ?, ?)
      ON CONFLICT (tenant) DO UPDATE SET cap = excluded.cap, per_request = excluded.per_request
    `).run(tenant, positiveInteger(cap), positiveInteger(perRequest));
  }

  reserve(tenant, task, attempt) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const policy = this.#db.prepare(
        'SELECT per_request FROM intake_budget WHERE tenant = ?',
      ).get(tenant);
      let result = 'unconfigured';
      if (policy) {
        const duplicate = this.#db.prepare(
          'SELECT 1 FROM intake_reservations WHERE tenant = ? AND task = ? AND attempt = ?',
        ).get(tenant, task, attempt);
        result = duplicate ? 'duplicate' : 'exhausted';
        if (!duplicate) {
          const update = this.#db.prepare(`
            UPDATE intake_budget SET reserved = reserved + per_request
            WHERE tenant = ? AND per_request <= cap - reserved
          `).run(tenant);
          if (update.changes) {
            this.#db.prepare('INSERT INTO intake_reservations VALUES (?, ?, ?, ?)')
              .run(tenant, task, attempt, policy.per_request);
            result = 'reserved';
          }
        }
      }
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  recordUsage(tenant, task, attempt, { inputTokens, outputTokens }) {
    for (const total of [inputTokens, outputTokens]) {
      if (!Number.isSafeInteger(total) || total < 0) throw new TypeError('Invalid token count.');
    }
    this.#db.prepare(`
      INSERT INTO intake_token_usage VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (tenant, task, attempt) DO NOTHING
    `).run(tenant, task, attempt, inputTokens, outputTokens);
  }

  usage(tenant) {
    return this.#db.prepare(`
      SELECT COUNT(*) AS reportedRequests,
             COALESCE(SUM(input_tokens), 0) AS inputTokens,
             COALESCE(SUM(output_tokens), 0) AS outputTokens
      FROM intake_token_usage WHERE tenant = ?
    `).get(tenant);
  }

  snapshot(tenant) {
    return this.#db.prepare(`
      SELECT cap AS capMicros, per_request AS perRequestMicros, reserved AS reservedMicros
      FROM intake_budget WHERE tenant = ?
    `).get(tenant) ?? null;
  }

  close() {
    this.#db.close();
  }
}
