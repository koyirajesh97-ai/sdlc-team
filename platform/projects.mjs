import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const projectColumns = `
  id, name, description, revision,
  created_at AS createdAt, updated_at AS updatedAt, archived_at AS archivedAt
`;
const decisionColumns = `
  id, project_id AS projectId, revision, title, body, created_at AS createdAt
`;

function text(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new TypeError(`Invalid ${label}.`);
  }
  return value.trim();
}

function identifier(value, label, max) {
  text(value, label, max);
  return value;
}

function limitOf(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 250) {
    throw new TypeError('Use a list limit of 1–250.');
  }
  return value;
}

function projectRow(row) {
  return row ? { ...row } : null;
}

export class ProjectConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProjectConflictError';
  }
}

export class ProjectRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS projects (
          tenant TEXT NOT NULL,
          id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision > 0),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          archived_at INTEGER,
          PRIMARY KEY (tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS projects_recent ON projects(tenant, updated_at DESC, id DESC);
        CREATE TABLE IF NOT EXISTS project_decisions (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, revision),
          UNIQUE (tenant, project_id, id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id)
        ) STRICT;
        CREATE TRIGGER IF NOT EXISTS project_decisions_no_update
          BEFORE UPDATE ON project_decisions BEGIN
            SELECT RAISE(ABORT, 'Project decisions are immutable.');
          END;
        CREATE TRIGGER IF NOT EXISTS project_decisions_no_delete
          BEFORE DELETE ON project_decisions BEGIN
            SELECT RAISE(ABORT, 'Project decisions are immutable.');
          END;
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

  create(tenant, { name, description = '' }) {
    const now = this.#clock();
    return projectRow(this.#db.prepare(`
      INSERT INTO projects (tenant, id, name, description, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?) RETURNING ${projectColumns}
    `).get(
      identifier(tenant, 'tenant', 200), randomUUID(), text(name, 'project name', 160),
      text(description, 'project description', 4000, true), now, now,
    ));
  }

  list(tenant, { includeArchived = false, limit = 100 } = {}) {
    if (typeof includeArchived !== 'boolean') throw new TypeError('Invalid archive filter.');
    return this.#db.prepare(`
      SELECT ${projectColumns} FROM projects
      WHERE tenant = ? AND (? OR archived_at IS NULL)
      ORDER BY updated_at DESC, id DESC LIMIT ?
    `).all(identifier(tenant, 'tenant', 200), Number(includeArchived), limitOf(limit)).map(projectRow);
  }

  get(tenant, id) {
    return projectRow(this.#db.prepare(`
      SELECT ${projectColumns} FROM projects WHERE tenant = ? AND id = ?
    `).get(identifier(tenant, 'tenant', 200), identifier(id, 'project ID', 128)));
  }

  #mutate(tenant, id, expectedRevision, callback) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
      throw new TypeError('Use a positive project revision.');
    }
    const tenantId = identifier(tenant, 'tenant', 200);
    const projectId = identifier(id, 'project ID', 128);
    return this.#write(() => {
      const project = this.get(tenantId, projectId);
      if (!project) return null;
      if (project.revision !== expectedRevision || project.archivedAt !== null) {
        throw new ProjectConflictError('The project changed or is archived.');
      }
      return callback(tenantId, projectId, this.#clock());
    });
  }

  update(tenant, id, expectedRevision, { name, description }) {
    if (name === undefined && description === undefined) {
      throw new TypeError('Provide a project name or description.');
    }
    const nextName = name === undefined ? null : text(name, 'project name', 160);
    const nextDescription = description === undefined ? null : text(description, 'project description', 4000, true);
    return this.#mutate(tenant, id, expectedRevision, (tenantId, projectId, now) =>
      projectRow(this.#db.prepare(`
        UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description),
                            revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND id = ? RETURNING ${projectColumns}
      `).get(nextName, nextDescription, now, tenantId, projectId)));
  }

  archive(tenant, id, expectedRevision) {
    return this.#mutate(tenant, id, expectedRevision, (tenantId, projectId, now) =>
      projectRow(this.#db.prepare(`
        UPDATE projects SET archived_at = ?, revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND id = ? RETURNING ${projectColumns}
      `).get(now, now, tenantId, projectId)));
  }

  addDecision(tenant, id, expectedRevision, { title, body }) {
    const decisionTitle = text(title, 'decision title', 160);
    const decisionBody = text(body, 'decision body', 8000);
    return this.#mutate(tenant, id, expectedRevision, (tenantId, projectId, now) => {
      const project = projectRow(this.#db.prepare(`
        UPDATE projects SET revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND id = ? RETURNING ${projectColumns}
      `).get(now, tenantId, projectId));
      const decision = this.#db.prepare(`
        INSERT INTO project_decisions (tenant, project_id, id, revision, title, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING ${decisionColumns}
      `).get(tenantId, projectId, randomUUID(), project.revision, decisionTitle, decisionBody, now);
      return { project, decision: { ...decision } };
    });
  }

  listDecisions(tenant, id, { limit = 100, beforeRevision = Number.MAX_SAFE_INTEGER } = {}) {
    if (!Number.isSafeInteger(beforeRevision) || beforeRevision < 1) {
      throw new TypeError('Use a positive decision revision cursor.');
    }
    const tenantId = identifier(tenant, 'tenant', 200);
    const projectId = identifier(id, 'project ID', 128);
    const bound = limitOf(limit);
    if (!this.get(tenantId, projectId)) return null;
    return this.#db.prepare(`
      SELECT ${decisionColumns} FROM project_decisions
      WHERE tenant = ? AND project_id = ? AND revision < ?
      ORDER BY revision DESC LIMIT ?
    `).all(tenantId, projectId, beforeRevision, bound).map((decision) => ({ ...decision }));
  }

  close() {
    this.#db.close();
  }
}
