import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const profileFields = new Set([
  'name', 'avatar', 'roleId', 'roleVersion', 'department', 'seniority',
  'managerId', 'model', 'skills', 'projectIds', 'status',
]);
const editableStatuses = new Set(['active', 'probation', 'leave']);
const idFormat = /^[A-Za-z0-9._~-]{1,128}$/;

export class EmployeeConflictError extends Error {}
export class EmployeeNotFoundError extends Error {}

function identifier(value) {
  if (typeof value !== 'string' || !idFormat.test(value)) throw new TypeError('Invalid employee profile identifier.');
  return value;
}

function label(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > 160 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError('Invalid employee ' + field + '.');
  }
  return value.trim();
}

function positive(value, field) {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('Invalid employee ' + field + '.');
  return value;
}

function identifierList(values) {
  if (!Array.isArray(values) || values.length > 100) throw new TypeError('Invalid employee assignments.');
  return [...new Set(values.map(identifier))];
}

function validateKeys(input) {
  if (!input || (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new TypeError('Invalid employee profile.');
  }
  const keys = Object.keys(input);
  if (!keys.length || keys.some(key => !profileFields.has(key))) throw new TypeError('Invalid employee profile fields.');
}

function profile(input) {
  const {
    name, roleId, roleVersion, department, avatar = null, seniority = null, managerId = null,
    model = null, skills = [], projectIds = [], status = 'active',
  } = input;
  if (!editableStatuses.has(status)) throw new TypeError('Invalid employee employment status.');
  return {
    name: label(name, 'name'),
    roleId: identifier(roleId),
    roleVersion: positive(roleVersion, 'role version'),
    department: label(department, 'department'),
    avatar: avatar === null ? null : identifier(avatar),
    seniority: seniority === null ? null : label(seniority, 'seniority'),
    managerId: managerId === null ? null : identifier(managerId),
    model: model === null ? null : label(model, 'model'),
    skills: identifierList(skills),
    projectIds: identifierList(projectIds),
    status,
  };
}

function validateLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new TypeError('Invalid employee result limit.');
}

function decode(row) {
  return row ? JSON.parse(row.profile) : null;
}

// Accepts the caller's SQLite connection so eligibility can be checked in the
// same write transaction as the assignment.
export function eligibleEmployees(db, tenant, projectId, candidate = null) {
  return db.prepare(`
    SELECT e.id, json_extract(e.profile, '$.name') AS name
    FROM employees e
    WHERE e.tenant = ? AND (? IS NULL OR e.id = ?)
      AND json_extract(e.profile, '$.status') IN ('active', 'probation')
      AND EXISTS (SELECT 1 FROM json_each(e.profile, '$.projectIds') WHERE value = ?)
    ORDER BY name, e.id
  `).all(tenant, candidate, candidate, projectId);
}

export class EmployeeStore {
  #db;
  #validateRole;
  #clock;

  constructor(databasePath, { validateRole = () => false, clock = Date.now } = {}) {
    if (typeof validateRole !== 'function') throw new TypeError('An approved role validator is required.');
    this.#validateRole = validateRole;
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS employees (
          tenant TEXT NOT NULL,
          id TEXT NOT NULL,
          manager_id TEXT,
          version INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          profile TEXT NOT NULL,
          PRIMARY KEY (tenant, id),
          FOREIGN KEY (tenant, manager_id) REFERENCES employees(tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS employee_reports ON employees(tenant, manager_id);
        CREATE INDEX IF NOT EXISTS employees_created ON employees(tenant, created_at DESC, id);
        CREATE TABLE IF NOT EXISTS employee_history (
          tenant TEXT NOT NULL,
          employee_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          event TEXT NOT NULL,
          profile TEXT NOT NULL,
          PRIMARY KEY (tenant, employee_id, version),
          FOREIGN KEY (tenant, employee_id) REFERENCES employees(tenant, id)
        ) STRICT;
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

  #checkRole(tenant, { roleId, roleVersion }) {
    if (this.#validateRole(tenant, roleId, roleVersion) !== true) {
      throw new TypeError('Select an approved, published role version.');
    }
  }

  #checkManager(tenant, employeeId, managerId) {
    if (managerId === null) return;
    const manager = this.get(tenant, managerId);
    if (!manager || manager.status === 'offboarded') throw new TypeError('Select an available manager in the same tenant.');
    const cycle = this.#db.prepare(`
      WITH RECURSIVE ancestors(id) AS (
        VALUES (?)
        UNION
        SELECT employees.manager_id FROM employees JOIN ancestors ON ancestors.id = employees.id
        WHERE employees.tenant = ? AND employees.manager_id IS NOT NULL
      )
      SELECT 1 FROM ancestors WHERE id = ?
    `).get(managerId, tenant, employeeId);
    if (cycle) throw new EmployeeConflictError('The manager assignment would create a reporting cycle.');
  }

  #record(tenant, employee, event) {
    this.#db.prepare('INSERT INTO employee_history VALUES (?, ?, ?, ?, ?)')
      .run(tenant, employee.id, employee.version, event, JSON.stringify(employee));
  }

  #current(tenant, id, expectedVersion) {
    positive(expectedVersion, 'version');
    const existing = this.get(tenant, id);
    if (!existing) throw new EmployeeNotFoundError('Employee not found.');
    if (existing.version !== expectedVersion) throw new EmployeeConflictError('The employee profile has changed.');
    return existing;
  }

  #save(tenant, current, details, event) {
    const next = { ...current, ...details, version: current.version + 1, updatedAt: this.#clock() };
    const update = this.#db.prepare(`
      UPDATE employees SET manager_id = ?, version = ?, profile = ?
      WHERE tenant = ? AND id = ? AND version = ?
    `).run(next.managerId, next.version, JSON.stringify(next), tenant, next.id, current.version);
    if (update.changes !== 1) throw new EmployeeConflictError('The employee profile has changed.');
    this.#record(tenant, next, event);
    return next;
  }

  create(tenant, input) {
    identifier(tenant);
    validateKeys(input);
    const details = profile(input);
    return this.#write(() => {
      this.#checkRole(tenant, details);
      const id = randomUUID();
      this.#checkManager(tenant, id, details.managerId);
      const now = this.#clock();
      const employee = { id, version: 1, ...details, createdAt: now, updatedAt: now };
      this.#db.prepare(`
        INSERT INTO employees (tenant, id, manager_id, version, created_at, profile) VALUES (?, ?, ?, ?, ?, ?)
      `).run(tenant, id, employee.managerId, employee.version, now, JSON.stringify(employee));
      this.#record(tenant, employee, 'hired');
      return employee;
    });
  }

  get(tenant, id) {
    return decode(this.#db.prepare('SELECT profile FROM employees WHERE tenant = ? AND id = ?')
      .get(identifier(tenant), identifier(id)));
  }

  list(tenant, { limit = 100 } = {}) {
    validateLimit(limit);
    return this.#db.prepare('SELECT profile FROM employees WHERE tenant = ? ORDER BY created_at DESC, id LIMIT ?')
      .all(identifier(tenant), limit).map(decode);
  }

  update(tenant, id, expectedVersion, patch) {
    validateKeys(patch);
    return this.#write(() => {
      const current = this.#current(tenant, id, expectedVersion);
      if (current.status === 'offboarded') throw new EmployeeConflictError('The employee has been offboarded.');
      const details = profile({ ...current, ...patch });
      if (details.roleId !== current.roleId || details.roleVersion !== current.roleVersion) {
        this.#checkRole(tenant, details);
      }
      this.#checkManager(tenant, id, details.managerId);
      return this.#save(tenant, current, details, 'updated');
    });
  }

  offboard(tenant, id, expectedVersion) {
    return this.#write(() => {
      const current = this.#current(tenant, id, expectedVersion);
      if (current.status === 'offboarded') return current;
      const reports = this.#db.prepare('SELECT profile FROM employees WHERE tenant = ? AND manager_id = ?')
        .all(tenant, id);
      for (const row of reports) this.#save(tenant, decode(row), { managerId: null }, 'manager-offboarded');
      return this.#save(tenant, current, { status: 'offboarded', projectIds: [], managerId: null }, 'offboarded');
    });
  }

  history(tenant, id, { limit = 100 } = {}) {
    validateLimit(limit);
    return this.#db.prepare(`
      SELECT event, profile FROM employee_history
      WHERE tenant = ? AND employee_id = ? ORDER BY version DESC LIMIT ?
    `).all(identifier(tenant), identifier(id), limit).map(row => ({ event: row.event, employee: decode(row) }));
  }

  close() {
    this.#db.close();
  }
}
