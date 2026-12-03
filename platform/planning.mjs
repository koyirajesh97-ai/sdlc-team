import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const sprintColumns = `
  id, project_id AS projectId, name, goal, starts_on AS startsOn, ends_on AS endsOn,
  status, revision, created_at AS createdAt, updated_at AS updatedAt
`;
const milestoneColumns = `
  id, project_id AS projectId, title, description, target_date AS targetDate,
  status, revision, created_at AS createdAt, updated_at AS updatedAt
`;
const sprintTransitions = new Map([
  ['planned', ['active', 'cancelled']],
  ['active', ['completed', 'cancelled']],
  ['completed', []],
  ['cancelled', []],
]);
const milestoneTransitions = new Map([
  ['planned', ['reached', 'cancelled']],
  ['reached', []],
  ['cancelled', []],
]);

function text(value, label, maximum, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > maximum || (!allowEmpty && !value.trim())) {
    throw new TypeError(`Invalid ${label}.`);
  }
  return value.trim();
}

function identifier(value, label, max = 128) {
  text(value, label, max);
  return value;
}

function calendarDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    throw new TypeError(`Invalid ${label}. Use YYYY-MM-DD.`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`Invalid ${label}. Use a calendar date.`);
  }
  return value;
}

function dateRange(startsOn, endsOn) {
  if (endsOn < startsOn) throw new TypeError('The sprint end date must be on or after its start date.');
}

function memberIds(value) {
  if (!Array.isArray(value) || value.length > 250) throw new TypeError('Use up to 250 sprint work items.');
  return [...new Set(Array.from(value, (id) => identifier(id, 'work item ID')))].sort();
}

function nextStatus(current, next, transitions, label) {
  const allowed = transitions.get(current);
  if (allowed.length === 0) throw new PlanningConflictError(`The ${label} is closed.`);
  if (next === undefined || next === current) return current;
  if (!allowed.includes(next)) throw new PlanningConflictError(`This ${label} status transition is unavailable.`);
  return next;
}

export class PlanningConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlanningConflictError';
  }
}

export class PlanningRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS project_sprints (
          tenant TEXT NOT NULL, project_id TEXT NOT NULL, id TEXT NOT NULL,
          name TEXT NOT NULL, goal TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('planned', 'active', 'completed', 'cancelled')),
          revision INTEGER NOT NULL CHECK (revision > 0),
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id),
          CHECK (ends_on >= starts_on)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS project_sprints_by_date ON project_sprints(tenant, project_id, starts_on, ends_on, id);
        CREATE TABLE IF NOT EXISTS project_sprint_items (
          tenant TEXT NOT NULL, project_id TEXT NOT NULL, sprint_id TEXT NOT NULL, item_id TEXT NOT NULL,
          PRIMARY KEY (tenant, project_id, sprint_id, item_id),
          FOREIGN KEY (tenant, project_id, sprint_id) REFERENCES project_sprints(tenant, project_id, id),
          FOREIGN KEY (tenant, project_id, item_id) REFERENCES project_work_items(tenant, project_id, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS project_milestones (
          tenant TEXT NOT NULL, project_id TEXT NOT NULL, id TEXT NOT NULL,
          title TEXT NOT NULL, description TEXT NOT NULL, target_date TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('planned', 'reached', 'cancelled')),
          revision INTEGER NOT NULL CHECK (revision > 0),
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS project_milestones_by_date ON project_milestones(tenant, project_id, target_date, id);
      `));
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #write(callback) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const value = callback();
      this.#db.exec('COMMIT');
      return value;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #project(tenant, projectId, write = false) {
    const project = this.#db.prepare('SELECT archived_at FROM projects WHERE tenant = ? AND id = ?')
      .get(identifier(tenant, 'tenant', 200), identifier(projectId, 'project ID'));
    if (write && project && project.archived_at !== null) {
      throw new PlanningConflictError('The project is archived.');
    }
    return project;
  }

  #mutate(tenant, projectId, recordId, expectedRevision, existing, apply) {
    identifier(recordId, 'planning record ID');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new TypeError('Invalid revision.');
    return this.#write(() => {
      if (!this.#project(tenant, projectId, true)) return null;
      const entry = existing();
      if (!entry) return null;
      if (entry.revision !== expectedRevision) throw new PlanningConflictError('The revision changed.');
      return apply(entry, this.#clock());
    });
  }

  listSprints(tenant, projectId) {
    if (!this.#project(tenant, projectId)) return null;
    return this.#db.prepare(`
      SELECT ${sprintColumns}, (
        SELECT json_group_array(item_id ORDER BY item_id) FROM project_sprint_items AS i
        WHERE i.tenant = s.tenant AND i.project_id = s.project_id AND i.sprint_id = s.id
      ) AS itemIds
      FROM project_sprints AS s WHERE tenant = ? AND project_id = ? ORDER BY starts_on, ends_on, id
    `).all(tenant, projectId).map((sprint) => ({ ...sprint, itemIds: JSON.parse(sprint.itemIds) }));
  }

  createSprint(tenant, projectId, { name, goal = '', startsOn, endsOn, itemIds = [] }) {
    const title = text(name, 'sprint name', 160);
    const aim = text(goal, 'sprint goal', 4000, true);
    const start = calendarDate(startsOn, 'sprint start date');
    const end = calendarDate(endsOn, 'sprint end date');
    dateRange(start, end);
    const items = memberIds(itemIds);
    return this.#write(() => {
      if (!this.#project(tenant, projectId, true)) return null;
      const now = this.#clock();
      const sprint = this.#db.prepare(`
        INSERT INTO project_sprints (tenant, project_id, id, name, goal, starts_on, ends_on,
          status, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'planned', 1, ?, ?) RETURNING ${sprintColumns}
      `).get(tenant, projectId, randomUUID(), title, aim, start, end, now, now);
      if (items.length) this.#setMembership(tenant, projectId, sprint.id, items);
      return { ...sprint, itemIds: items };
    });
  }

  #members(tenant, projectId, sprintId) {
    return this.#db.prepare(`
      SELECT item_id AS id FROM project_sprint_items
      WHERE tenant = ? AND project_id = ? AND sprint_id = ? ORDER BY item_id
    `).all(tenant, projectId, sprintId).map(({ id }) => id);
  }

  #setMembership(tenant, projectId, sprintId, ids) {
    if (ids.length) {
      const placeholders = ids.map(() => '?').join(', ');
      const { count } = this.#db.prepare(`
        SELECT count(*) AS count FROM project_work_items
        WHERE tenant = ? AND project_id = ? AND id IN (${placeholders})
      `).get(tenant, projectId, ...ids);
      if (count !== ids.length) throw new PlanningConflictError('A sprint item is unavailable in this project.');
    }
    this.#db.prepare('DELETE FROM project_sprint_items WHERE tenant = ? AND project_id = ? AND sprint_id = ?')
      .run(tenant, projectId, sprintId);
    const insert = this.#db.prepare('INSERT INTO project_sprint_items VALUES (?, ?, ?, ?)');
    for (const id of ids) insert.run(tenant, projectId, sprintId, id);
  }

  updateSprint(tenant, projectId, sprintId, expectedRevision, { name, goal, startsOn, endsOn, status, itemIds }) {
    if ([name, goal, startsOn, endsOn, status, itemIds].every((value) => value === undefined)) {
      throw new TypeError('Provide sprint changes.');
    }
    const title = name === undefined ? null : text(name, 'sprint name', 160);
    const aim = goal === undefined ? null : text(goal, 'sprint goal', 4000, true);
    const start = startsOn === undefined ? null : calendarDate(startsOn, 'sprint start date');
    const end = endsOn === undefined ? null : calendarDate(endsOn, 'sprint end date');
    const items = itemIds === undefined ? null : memberIds(itemIds);
    return this.#mutate(tenant, projectId, sprintId, expectedRevision, () => this.#db.prepare(`
      SELECT ${sprintColumns} FROM project_sprints WHERE tenant = ? AND project_id = ? AND id = ?
    `).get(tenant, projectId, sprintId), (previous, now) => {
      const target = nextStatus(previous.status, status, sprintTransitions, 'sprint');
      dateRange(start ?? previous.startsOn, end ?? previous.endsOn);
      if (items) this.#setMembership(tenant, projectId, sprintId, items);
      const changed = this.#db.prepare(`
        UPDATE project_sprints
        SET name = COALESCE(?, name), goal = COALESCE(?, goal), starts_on = COALESCE(?, starts_on),
          ends_on = COALESCE(?, ends_on), status = ?, revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND project_id = ? AND id = ? RETURNING ${sprintColumns}
      `).get(title, aim, start, end, target, now, tenant, projectId, sprintId);
      return { ...changed, itemIds: items ?? this.#members(tenant, projectId, sprintId) };
    });
  }

  listMilestones(tenant, projectId) {
    if (!this.#project(tenant, projectId)) return null;
    return this.#db.prepare(`
      SELECT ${milestoneColumns} FROM project_milestones
      WHERE tenant = ? AND project_id = ? ORDER BY target_date, id
    `).all(tenant, projectId).map((milestone) => ({ ...milestone }));
  }

  createMilestone(tenant, projectId, { title, targetDate, description = '' }) {
    const heading = text(title, 'milestone title', 160);
    const details = text(description, 'milestone description', 4000, true);
    const target = calendarDate(targetDate, 'milestone target date');
    return this.#write(() => {
      if (!this.#project(tenant, projectId, true)) return null;
      const now = this.#clock();
      const entry = this.#db.prepare(`
        INSERT INTO project_milestones (tenant, project_id, id, title, description, target_date,
          status, revision, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'planned', 1, ?, ?) RETURNING ${milestoneColumns}
      `).get(tenant, projectId, randomUUID(), heading, details, target, now, now);
      return { ...entry };
    });
  }

  updateMilestone(tenant, projectId, milestoneId, expectedRevision, { title, description, targetDate, status }) {
    if ([title, description, targetDate, status].every((value) => value === undefined)) {
      throw new TypeError('Provide milestone changes.');
    }
    const heading = title === undefined ? null : text(title, 'milestone title', 160);
    const details = description === undefined ? null : text(description, 'milestone description', 4000, true);
    const date = targetDate === undefined ? null : calendarDate(targetDate, 'milestone target date');
    return this.#mutate(tenant, projectId, milestoneId, expectedRevision, () => this.#db.prepare(`
      SELECT ${milestoneColumns} FROM project_milestones WHERE tenant = ? AND project_id = ? AND id = ?
    `).get(tenant, projectId, milestoneId), (previous, now) => {
      const target = nextStatus(previous.status, status, milestoneTransitions, 'milestone');
      const changed = this.#db.prepare(`
        UPDATE project_milestones
        SET title = COALESCE(?, title), description = COALESCE(?, description), target_date = COALESCE(?, target_date),
          status = ?, revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND project_id = ? AND id = ? RETURNING ${milestoneColumns}
      `).get(heading, details, date, target, now, tenant, projectId, milestoneId);
      return { ...changed };
    });
  }

  close() {
    this.#db.close();
  }
}
