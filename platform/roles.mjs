import { DatabaseSync } from 'node:sqlite';

const fields = new Set([
  'name', 'department', 'responsibilities', 'seniority', 'skills', 'modelRequirements',
  'reportsToRoleId', 'hiringConditions', 'acceptanceCriteria', 'requestedTools',
]);
const identifierPattern = /^[A-Za-z0-9._~-]{1,128}$/;
const roleColumns = `
  r.id, r.revision, r.latest_version AS latestVersion, r.active_version AS activeVersion,
  r.created_at AS createdAt, r.updated_at AS updatedAt,
  latest.definition AS latestDefinition, active.definition AS activeDefinition
`;
const roleTables = `
  FROM roles AS r
  JOIN role_definitions AS latest
    ON latest.tenant = r.tenant AND latest.role_id = r.id AND latest.version = r.latest_version
  LEFT JOIN role_definitions AS active
    ON active.tenant = r.tenant AND active.role_id = r.id AND active.version = r.active_version
`;

export class RoleConflictError extends Error {}
export class RoleNotFoundError extends Error {}

function identifier(value) {
  if (typeof value !== 'string' || !identifierPattern.test(value)) throw new TypeError('Invalid role identifier.');
  return value;
}

function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError('Invalid role revision, version or limit.');
  return value;
}

function label(value, key, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(`Invalid role ${key}.`);
  }
  return value.trim();
}

function labels(values, key, min = 0) {
  if (!Array.isArray(values) || values.length < min || values.length > 25) {
    throw new TypeError(`Invalid role ${key}.`);
  }
  return Array.from(new Set(Array.from(values, (value) => label(value, key, 500))));
}

function validateDefinition(input) {
  const prototype = input && Object.getPrototypeOf(input);
  if (!input || (prototype !== Object.prototype && prototype !== null) ||
      Object.keys(input).some((key) => !fields.has(key))) {
    throw new TypeError('Invalid role definition fields.');
  }
  const {
    name, department, responsibilities, seniority = null, skills = [], modelRequirements = [],
    reportsToRoleId = null, hiringConditions = [], acceptanceCriteria = [], requestedTools = [],
  } = input;
  return {
    name: label(name, 'name'),
    department: label(department, 'department'),
    responsibilities: labels(responsibilities, 'responsibilities', 1),
    seniority: seniority === null ? null : label(seniority, 'seniority'),
    skills: labels(skills, 'skills'),
    modelRequirements: labels(modelRequirements, 'model requirements'),
    reportsToRoleId: reportsToRoleId === null ? null : identifier(reportsToRoleId),
    hiringConditions: labels(hiringConditions, 'hiring conditions'),
    acceptanceCriteria: labels(acceptanceCriteria, 'acceptance criteria'),
    // These describe desired capabilities. Platform authorization is external to the registry.
    requestedTools: labels(requestedTools, 'requested tools'),
  };
}

function decodeRole(row) {
  return row ? {
    ...row,
    latestDefinition: JSON.parse(row.latestDefinition),
    activeDefinition: JSON.parse(row.activeDefinition),
  } : null;
}

export class RoleRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS roles (
          tenant TEXT NOT NULL,
          id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision > 0),
          latest_version INTEGER NOT NULL CHECK (latest_version > 0),
          active_version INTEGER CHECK (active_version > 0 AND active_version <= latest_version),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS roles_recent ON roles(tenant, updated_at DESC, id);
        CREATE TABLE IF NOT EXISTS role_definitions (
          tenant TEXT NOT NULL,
          role_id TEXT NOT NULL,
          version INTEGER NOT NULL CHECK (version > 0),
          definition TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, role_id, version),
          FOREIGN KEY (tenant, role_id) REFERENCES roles(tenant, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS role_events (
          tenant TEXT NOT NULL,
          role_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          version INTEGER NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('drafted', 'published', 'rolled-back')),
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, role_id, revision),
          FOREIGN KEY (tenant, role_id, version) REFERENCES role_definitions(tenant, role_id, version)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS role_publications ON role_events(tenant, role_id, version, action);
        CREATE TRIGGER IF NOT EXISTS role_definitions_no_update BEFORE UPDATE ON role_definitions
          BEGIN SELECT RAISE(ABORT, 'Role definitions are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS role_definitions_no_delete BEFORE DELETE ON role_definitions
          BEGIN SELECT RAISE(ABORT, 'Role definitions are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS role_events_no_update BEFORE UPDATE ON role_events
          BEGIN SELECT RAISE(ABORT, 'Role events are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS role_events_no_delete BEFORE DELETE ON role_events
          BEGIN SELECT RAISE(ABORT, 'Role events are immutable.'); END;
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

  #record(tenant, id, revision, version, action, now) {
    this.#db.prepare('INSERT INTO role_events (tenant, role_id, revision, version, action, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tenant, id, revision, version, action, now);
  }

  #requireCurrent(tenant, id, expectedRevision) {
    const current = this.get(tenant, id);
    if (!current) throw new RoleNotFoundError('Role not found.');
    if (current.revision !== expectedRevision) throw new RoleConflictError('The role has changed.');
    return current;
  }

  #activate(tenant, current, version, definition, action) {
    let managerId = definition.reportsToRoleId;
    const seen = new Set([current.id]);
    while (managerId !== null) {
      if (seen.has(managerId)) throw new RoleConflictError('The published role would create a reporting cycle.');
      seen.add(managerId);
      const manager = this.get(tenant, managerId)?.activeDefinition;
      if (!manager) throw new RoleConflictError('Publish the reporting role before assigning it as manager.');
      managerId = manager.reportsToRoleId;
    }

    const now = this.#clock();
    const revision = current.revision + 1;
    this.#db.prepare(`
      UPDATE roles SET active_version = ?, revision = ?, updated_at = ? WHERE tenant = ? AND id = ?
    `).run(version, revision, now, tenant, current.id);
    this.#record(tenant, current.id, revision, version, action, now);
    return this.get(tenant, current.id);
  }

  get(tenant, id) {
    return decodeRole(this.#db.prepare(`
      SELECT ${roleColumns} ${roleTables} WHERE r.tenant = ? AND r.id = ?
    `).get(identifier(tenant), identifier(id)));
  }

  list(tenant, { limit = 100 } = {}) {
    return this.#db.prepare(`
      SELECT ${roleColumns} ${roleTables} WHERE r.tenant = ? ORDER BY r.updated_at DESC, r.id LIMIT ?
    `).all(identifier(tenant), integer(limit, 1, 250)).map(decodeRole);
  }

  createDraft(tenant, id, expectedRevision, input) {
    identifier(tenant);
    identifier(id);
    integer(expectedRevision, 0);
    const definition = validateDefinition(input);
    return this.#write(() => {
      const current = expectedRevision === 0 ? this.get(tenant, id) : this.#requireCurrent(tenant, id, expectedRevision);
      if (current && expectedRevision === 0) throw new RoleConflictError('Role already exists.');
      const now = this.#clock();
      const version = (current?.latestVersion ?? 0) + 1;
      const revision = (current?.revision ?? 0) + 1;
      if (current) {
        this.#db.prepare('UPDATE roles SET revision = ?, latest_version = ?, updated_at = ? WHERE tenant = ? AND id = ?')
          .run(revision, version, now, tenant, id);
      } else {
        this.#db.prepare('INSERT INTO roles (tenant, id, revision, latest_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(tenant, id, revision, version, now, now);
      }
      this.#db.prepare('INSERT INTO role_definitions (tenant, role_id, version, definition, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(tenant, id, version, JSON.stringify(definition), now);
      this.#record(tenant, id, revision, version, 'drafted', now);
      return this.get(tenant, id);
    });
  }

  publish(tenant, id, expectedRevision, version) {
    integer(expectedRevision, 1);
    integer(version, 1);
    return this.#write(() => {
      const current = this.#requireCurrent(tenant, id, expectedRevision);
      if (version !== current.latestVersion || this.getVersion(tenant, id, version).published) {
        throw new RoleConflictError('Select the latest unpublished role draft.');
      }
      return this.#activate(tenant, current, version, current.latestDefinition, 'published');
    });
  }

  rollback(tenant, id, expectedRevision, version) {
    integer(expectedRevision, 1);
    integer(version, 1);
    return this.#write(() => {
      const current = this.#requireCurrent(tenant, id, expectedRevision);
      const target = this.getVersion(tenant, id, version);
      if (!target?.published || version === current.activeVersion) {
        throw new RoleConflictError('Select a previously published, inactive role version.');
      }
      return this.#activate(tenant, current, version, target.definition, 'rolled-back');
    });
  }

  getVersion(tenant, id, version) {
    const row = this.#db.prepare(`
      SELECT d.version, d.definition, d.created_at AS createdAt,
        EXISTS(SELECT 1 FROM role_events AS e WHERE e.tenant = d.tenant AND e.role_id = d.role_id
          AND e.version = d.version AND e.action = 'published') AS published
      FROM role_definitions AS d WHERE d.tenant = ? AND d.role_id = ? AND d.version = ?
    `).get(identifier(tenant), identifier(id), integer(version, 1));
    return row ? { ...row, published: Boolean(row.published), definition: JSON.parse(row.definition) } : null;
  }

  history(tenant, id, { limit = 100 } = {}) {
    return this.#db.prepare(`
      SELECT revision, version, action, created_at AS createdAt FROM role_events
      WHERE tenant = ? AND role_id = ? ORDER BY revision DESC LIMIT ?
    `).all(identifier(tenant), identifier(id), integer(limit, 1, 250)).map((row) => ({ ...row }));
  }

  isAssignable(tenant, id, version) {
    return Boolean(this.#db.prepare('SELECT 1 FROM roles WHERE tenant = ? AND id = ? AND active_version = ?')
      .get(identifier(tenant), identifier(id), integer(version, 1)));
  }

  close() {
    this.#db.close();
  }
}
