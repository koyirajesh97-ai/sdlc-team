import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { eligibleEmployees } from './employees.mjs';
import { INTAKE_KIND } from './intake.mjs';

const parentKinds = {
  epic: [],
  story: ['epic'],
  task: ['epic', 'story'],
  bug: ['epic', 'story', 'task'],
};
const priorities = new Set(['low', 'normal', 'high', 'urgent']);
export const workItemTransitions = Object.freeze({
  todo: Object.freeze(['in_progress', 'blocked', 'cancelled']),
  in_progress: Object.freeze(['todo', 'blocked', 'done', 'cancelled']),
  blocked: Object.freeze(['todo', 'in_progress', 'cancelled']),
  done: Object.freeze(['todo']),
  cancelled: Object.freeze(['todo']),
});
const columns = `
  id, project_id AS projectId, parent_id AS parentId, kind, title, description,
  acceptance_criteria AS acceptanceCriteria, priority, state, revision,
  created_at AS createdAt, updated_at AS updatedAt,
  assigned_employee_id AS assignedEmployeeId, assigned_employee_name AS assignedEmployeeName,
  skill_versions AS skillVersions
`;

function text(value, label, maximum, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > maximum || (!allowEmpty && !value.trim())) {
    throw new TypeError(`Invalid ${label}.`);
  }
  return value.trim();
}

function identifier(value, label, maximum = 128) {
  text(value, label, maximum);
  return value;
}

function kindOf(value) {
  if (typeof value !== 'string' || !Object.hasOwn(parentKinds, value)) throw new TypeError('Invalid work item kind.');
  return value;
}

function stateOf(value) {
  if (typeof value !== 'string' || !Object.hasOwn(workItemTransitions, value)) throw new TypeError('Invalid work item state.');
  return value;
}

function priorityOf(value) {
  if (!priorities.has(value)) throw new TypeError('Invalid work item priority.');
  return value;
}

function criteriaOf(value) {
  if (!Array.isArray(value) || value.length > 20) throw new TypeError('Invalid acceptance criteria.');
  return JSON.stringify(Array.from(value, (criterion) => text(criterion, 'acceptance criterion', 1000)));
}

function positiveInteger(value, label, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new TypeError(`Invalid ${label}.`);
  return value;
}

function dependenciesOf(value) {
  if (!Array.isArray(value) || value.length > 100) throw new TypeError('Invalid prerequisites.');
  return [...new Set(Array.from(value, (id) => identifier(id, 'prerequisite work item ID')))].sort();
}

function skillVersionsOf(value) {
  if (!Array.isArray(value) || value.length > 40) throw new TypeError('Invalid work item skill versions.');
  const ids = new Set();
  return Array.from(value, (pin) => {
    if (
      !pin || typeof pin !== 'object' || Array.isArray(pin) || Object.keys(pin).length !== 2 ||
      !Object.hasOwn(pin, 'id') || !Object.hasOwn(pin, 'version') ||
      typeof pin.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(pin.id) || ids.has(pin.id)
    ) {
      throw new TypeError('Use one exact version per work item skill.');
    }
    ids.add(pin.id);
    return { id: pin.id, version: positiveInteger(pin.version, 'work item skill version') };
  });
}

const dependencyColumn = `(
  SELECT json_group_array(prerequisite_id ORDER BY prerequisite_id)
  FROM project_work_item_dependencies AS d
  WHERE d.tenant = project_work_items.tenant AND d.project_id = project_work_items.project_id
    AND d.item_id = project_work_items.id
) AS dependsOn`;

function itemRow(row, dependencies) {
  if (!row) return null;
  return {
    ...row,
    acceptanceCriteria: JSON.parse(row.acceptanceCriteria),
    dependsOn: dependencies ?? JSON.parse(row.dependsOn),
    skillVersions: JSON.parse(row.skillVersions),
  };
}

function intakeStories(output) {
  try {
    const { backlog } = JSON.parse(output);
    if (!Array.isArray(backlog) || !backlog.length || backlog.length > 30) throw new TypeError();
    return backlog.map((story) => {
      if (!Array.isArray(story?.acceptanceCriteria) || !story.acceptanceCriteria.length) throw new TypeError();
      return {
        kind: 'story',
        title: text(story.title, 'work item title', 160),
        description: text(story.description, 'work item description', 8000),
        criteria: criteriaOf(story.acceptanceCriteria),
        parentId: null,
        priority: 'normal',
      };
    });
  } catch {
    throw new WorkItemConflictError('The intake backlog cannot be imported as project stories. Check title and acceptance criteria limits.');
  }
}

export class WorkItemConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WorkItemConflictError';
  }
}

export class WorkItemRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => {
        this.#db.exec(`
        CREATE TABLE IF NOT EXISTS project_work_items (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          id TEXT NOT NULL,
          parent_id TEXT,
          kind TEXT NOT NULL CHECK (kind IN ('epic', 'story', 'task', 'bug')),
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          acceptance_criteria TEXT NOT NULL,
          priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
          state TEXT NOT NULL CHECK (state IN ('todo', 'in_progress', 'blocked', 'done', 'cancelled')),
          revision INTEGER NOT NULL CHECK (revision > 0),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          assigned_employee_id TEXT,
          assigned_employee_name TEXT,
          skill_versions TEXT NOT NULL DEFAULT '[]',
          PRIMARY KEY (tenant, project_id, id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id),
          FOREIGN KEY (tenant, project_id, parent_id) REFERENCES project_work_items(tenant, project_id, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS work_items_recent
          ON project_work_items(tenant, project_id, updated_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS work_items_children
          ON project_work_items(tenant, project_id, parent_id, updated_at DESC, id DESC);
        CREATE TABLE IF NOT EXISTS project_work_item_events (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('created', 'updated', 'transitioned')),
          timestamp INTEGER NOT NULL,
          snapshot TEXT NOT NULL,
          PRIMARY KEY (tenant, project_id, item_id, revision),
          FOREIGN KEY (tenant, project_id, item_id) REFERENCES project_work_items(tenant, project_id, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS project_work_item_dependencies (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          prerequisite_id TEXT NOT NULL,
          CHECK (item_id <> prerequisite_id),
          PRIMARY KEY (tenant, project_id, item_id, prerequisite_id),
          FOREIGN KEY (tenant, project_id, item_id) REFERENCES project_work_items(tenant, project_id, id),
          FOREIGN KEY (tenant, project_id, prerequisite_id) REFERENCES project_work_items(tenant, project_id, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS work_items_prerequisite ON
          project_work_item_dependencies(tenant, project_id, prerequisite_id, item_id);
        CREATE TABLE IF NOT EXISTS project_intake_imports (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          intake_id TEXT NOT NULL,
          imported_at INTEGER NOT NULL,
          story_ids TEXT NOT NULL,
          PRIMARY KEY (tenant, project_id, intake_id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id),
          FOREIGN KEY (tenant, intake_id) REFERENCES tasks(tenant, id)
        ) STRICT;
      `);
        const existingColumns = new Set(this.#db.prepare('PRAGMA table_info(project_work_items)').all().map(({ name }) => name));
        if (!existingColumns.has('assigned_employee_id')) {
          this.#db.exec('ALTER TABLE project_work_items ADD COLUMN assigned_employee_id TEXT');
        }
        if (!existingColumns.has('assigned_employee_name')) {
          this.#db.exec('ALTER TABLE project_work_items ADD COLUMN assigned_employee_name TEXT');
        }
        if (!existingColumns.has('skill_versions')) {
          this.#db.exec("ALTER TABLE project_work_items ADD COLUMN skill_versions TEXT NOT NULL DEFAULT '[]'");
        }
      });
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

  #project(tenant, projectId) {
    return this.#db.prepare('SELECT archived_at FROM projects WHERE tenant = ? AND id = ?').get(
      identifier(tenant, 'tenant', 200), identifier(projectId, 'project ID'),
    );
  }

  #record(tenant, item, type) {
    this.#db.prepare(`
      INSERT INTO project_work_item_events (tenant, project_id, item_id, revision, type, timestamp, snapshot)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(tenant, item.projectId, item.id, item.revision, type, item.updatedAt, JSON.stringify(item));
    return item;
  }

  create(tenant, projectId, {
    kind, title, description = '', parentId = null, priority = 'normal', acceptanceCriteria = [], dependsOn = [],
    assignedEmployeeId = null,
  }, { onCreate } = {}) {
    const itemKind = kindOf(kind);
    const itemTitle = text(title, 'work item title', 160);
    const itemDescription = text(description, 'work item description', 8000, true);
    const itemPriority = priorityOf(priority);
    const itemCriteria = criteriaOf(acceptanceCriteria);
    const dependencies = dependenciesOf(dependsOn);
    return this.#write(() => {
      const project = this.#project(tenant, projectId);
      if (!project) return null;
      if (project.archived_at !== null) throw new WorkItemConflictError('The project is archived.');
      if (parentId !== null) {
        const parent = this.get(tenant, projectId, parentId);
        if (!parent || !parentKinds[itemKind].includes(parent.kind)) {
          throw new WorkItemConflictError('The parent is unavailable or incompatible.');
        }
      }
      const assignee = this.#assignee(tenant, projectId, assignedEmployeeId);
      const item = this.#insert(tenant, projectId, {
        kind: itemKind, title: itemTitle, description: itemDescription,
        priority: itemPriority, criteria: itemCriteria, parentId, dependencies, assignee,
      }, this.#clock());
      onCreate?.(this.#db, item);
      return item;
    });
  }

  #insert(tenant, projectId, { kind, title, description, priority, criteria, parentId, dependencies = [], assignee = null }, now) {
    const row = this.#db.prepare(`
      INSERT INTO project_work_items (
        tenant, project_id, id, parent_id, kind, title, description,
        acceptance_criteria, priority, state, revision, created_at, updated_at, assigned_employee_id, assigned_employee_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'todo', 1, ?, ?, ?, ?)
      RETURNING ${columns}
    `).get(tenant, projectId, randomUUID(), parentId, kind, title, description, criteria, priority, now, now,
      assignee?.id ?? null, assignee?.name ?? null);
    if (dependencies.length) this.#replaceDependencies(tenant, projectId, row.id, dependencies, row.state);
    return this.#record(tenant, itemRow(row, dependencies), 'created');
  }

  #replaceDependencies(tenant, projectId, itemId, dependencies, state) {
    if (dependencies.length) {
      const parameters = dependencies.map(() => '?').join(', ');
      const prerequisites = this.#db.prepare(`
        SELECT state FROM project_work_items WHERE tenant = ? AND project_id = ? AND id IN (${parameters})
      `).all(tenant, projectId, ...dependencies);
      if (prerequisites.length !== dependencies.length) {
        throw new WorkItemConflictError('A prerequisite is unavailable in this project.');
      }
      const cycle = this.#db.prepare(`
        WITH RECURSIVE dependents(id) AS (
          SELECT ?
          UNION
          SELECT d.item_id FROM project_work_item_dependencies AS d
          JOIN dependents AS x ON x.id = d.prerequisite_id
          WHERE d.tenant = ? AND d.project_id = ?
        )
        SELECT 1 FROM dependents WHERE id IN (${parameters}) LIMIT 1
      `).get(itemId, tenant, projectId, ...dependencies);
      if (cycle) throw new WorkItemConflictError('Prerequisites cannot form a cycle.');
      if ((state === 'in_progress' || state === 'done') && prerequisites.some(({ state }) => state !== 'done')) {
        throw new WorkItemConflictError('Complete all prerequisites before starting or completing this work.');
      }
    }
    this.#db.prepare(`
      DELETE FROM project_work_item_dependencies WHERE tenant = ? AND project_id = ? AND item_id = ?
    `).run(tenant, projectId, itemId);
    const insert = this.#db.prepare(`INSERT INTO project_work_item_dependencies VALUES (?, ?, ?, ?)`);
    for (const prerequisite of dependencies) insert.run(tenant, projectId, itemId, prerequisite);
  }

  importIntake(tenant, projectId, intakeId) {
    identifier(intakeId, 'intake ID');
    return this.#write(() => {
      const project = this.#project(tenant, projectId);
      if (!project) return null;
      if (project.archived_at !== null) throw new WorkItemConflictError('The project is archived.');

      const receipt = this.#db.prepare(`
        SELECT imported_at AS importedAt, story_ids AS storyIds FROM project_intake_imports
        WHERE tenant = ? AND project_id = ? AND intake_id = ?
      `).get(tenant, projectId, intakeId);
      if (receipt) {
        return { projectId, intakeId, importedAt: receipt.importedAt, storyIds: JSON.parse(receipt.storyIds) };
      }

      if (!this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'tasks'").get()) {
        return null;
      }
      const intake = this.#db.prepare('SELECT status, output FROM tasks WHERE tenant = ? AND id = ? AND kind = ?')
        .get(tenant, intakeId, INTAKE_KIND);
      if (!intake) return null;
      if (intake.status !== 'succeeded') throw new WorkItemConflictError('The intake has not completed successfully.');

      const stories = intakeStories(intake.output);
      const importedAt = this.#clock();
      const storyIds = stories.map((story) => this.#insert(tenant, projectId, story, importedAt).id);
      this.#db.prepare(`
        INSERT INTO project_intake_imports (tenant, project_id, intake_id, imported_at, story_ids)
        VALUES (?, ?, ?, ?, ?)
      `).run(tenant, projectId, intakeId, importedAt, JSON.stringify(storyIds));
      return { projectId, intakeId, importedAt, storyIds };
    });
  }

  get(tenant, projectId, id) {
    return itemRow(this.#db.prepare(`
      SELECT ${columns}, ${dependencyColumn} FROM project_work_items WHERE tenant = ? AND project_id = ? AND id = ?
    `).get(identifier(tenant, 'tenant', 200), identifier(projectId, 'project ID'), identifier(id, 'work item ID')));
  }

  list(tenant, projectId, { kind, state, parentId, limit = 100 } = {}) {
    const predicates = ['tenant = ?', 'project_id = ?'];
    const parameters = [tenant, projectId];
    if (kind !== undefined) {
      predicates.push('kind = ?');
      parameters.push(kindOf(kind));
    }
    if (state !== undefined) {
      predicates.push('state = ?');
      parameters.push(stateOf(state));
    }
    if (parentId === null) predicates.push('parent_id IS NULL');
    if (parentId !== null && parentId !== undefined) {
      predicates.push('parent_id = ?');
      parameters.push(identifier(parentId, 'parent work item ID'));
    }
    parameters.push(positiveInteger(limit, 'work item limit', 250));
    if (!this.#project(tenant, projectId)) return null;
    return this.#db.prepare(`
      SELECT ${columns}, ${dependencyColumn} FROM project_work_items WHERE ${predicates.join(' AND ')}
      ORDER BY updated_at DESC, id DESC LIMIT ?
    `).all(...parameters).map((row) => itemRow(row));
  }

  #mutate(tenant, projectId, id, revision, apply) {
    positiveInteger(revision, 'work item revision');
    return this.#write(() => {
      const project = this.#project(tenant, projectId);
      const item = project && this.get(tenant, projectId, id);
      if (!item) return null;
      if (project.archived_at !== null) throw new WorkItemConflictError('The project is archived.');
      if (item.revision !== revision) throw new WorkItemConflictError('The work item revision changed.');
      return apply(item, this.#clock());
    });
  }

  #assignee(tenant, projectId, id) {
    if (id === null) return null;
    identifier(id, 'employee ID');
    const [employee] = eligibleEmployees(this.#db, tenant, projectId, id);
    if (!employee) throw new WorkItemConflictError('Choose an available employee in this project.');
    return employee;
  }

  update(tenant, projectId, id, expectedRevision, {
    title, description, priority, acceptanceCriteria, assignedEmployeeId, dependsOn, skillVersions,
  }) {
    if ([title, description, priority, acceptanceCriteria, assignedEmployeeId, dependsOn, skillVersions]
      .every((value) => value === undefined)) {
      throw new TypeError('Provide work item changes.');
    }
    const newTitle = title === undefined ? null : text(title, 'work item title', 160);
    const newDescription = description === undefined ? null : text(description, 'work item description', 8000, true);
    const newPriority = priority === undefined ? null : priorityOf(priority);
    const newCriteria = acceptanceCriteria === undefined ? null : criteriaOf(acceptanceCriteria);
    const dependencies = dependsOn === undefined ? null : dependenciesOf(dependsOn);
    const newPins = skillVersions === undefined ? null : skillVersionsOf(skillVersions);
    return this.#mutate(tenant, projectId, id, expectedRevision, (item, now) => {
      const assignee = assignedEmployeeId === undefined
        ? { id: item.assignedEmployeeId, name: item.assignedEmployeeName }
        : this.#assignee(tenant, projectId, assignedEmployeeId);
      if (newPins) this.#checkSkillVersions(tenant, item.skillVersions, newPins);
      if (dependencies) this.#replaceDependencies(tenant, projectId, id, dependencies, item.state);
      const row = this.#db.prepare(`
        UPDATE project_work_items
        SET title = COALESCE(?, title), description = COALESCE(?, description),
          priority = COALESCE(?, priority), acceptance_criteria = COALESCE(?, acceptance_criteria),
          assigned_employee_id = ?, assigned_employee_name = ?, skill_versions = COALESCE(?, skill_versions),
          revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND project_id = ? AND id = ?
        RETURNING ${columns}
      `).get(newTitle, newDescription, newPriority, newCriteria, assignee?.id ?? null, assignee?.name ?? null,
        newPins ? JSON.stringify(newPins) : null, now, tenant, projectId, id);
      return this.#record(tenant, itemRow(row, dependencies ?? item.dependsOn), 'updated');
    });
  }

  #checkSkillVersions(tenant, current, requested) {
    const existing = new Map(current.map(({ id, version }) => [id, version]));
    const added = requested.filter(({ id, version }) => existing.get(id) !== version);
    if (!added.length) return;
    const unavailable = () => new WorkItemConflictError('Choose a skill version currently published in this organization.');
    if (!this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'skill_events'").get()) {
      throw unavailable();
    }
    const published = this.#db.prepare(`
      SELECT 1 FROM skills AS s JOIN skill_events AS e
        ON e.tenant = s.tenant AND e.skill_id = s.id AND e.version = s.active_version
      WHERE s.tenant = ? AND s.id = ? AND s.active_version = ? AND e.action = 'published'
    `);
    for (const { id, version } of added) {
      if (!published.get(tenant, id, version)) throw unavailable();
    }
  }

  transition(tenant, projectId, id, expectedRevision, state) {
    const target = stateOf(state);
    return this.#mutate(tenant, projectId, id, expectedRevision, (item, now) => {
      if (!workItemTransitions[item.state].includes(target)) {
        throw new WorkItemConflictError('This work item state transition is unavailable.');
      }
      if ((target === 'in_progress' || target === 'done') && this.#unfinishedPrerequisite(tenant, projectId, id)) {
        throw new WorkItemConflictError('Complete all prerequisites before starting or completing this work.');
      }
      if (item.state === 'done' && this.#activeDependent(tenant, projectId, id)) {
        throw new WorkItemConflictError('Return active or completed dependent work to the backlog before reopening its prerequisite.');
      }
      const row = this.#db.prepare(`
        UPDATE project_work_items SET state = ?, revision = revision + 1, updated_at = ?
        WHERE tenant = ? AND project_id = ? AND id = ? RETURNING ${columns}
      `).get(target, now, tenant, projectId, id);
      return this.#record(tenant, itemRow(row, item.dependsOn), 'transitioned');
    });
  }

  #unfinishedPrerequisite(tenant, projectId, id) {
    return this.#db.prepare(`
      SELECT 1 FROM project_work_item_dependencies AS d
      JOIN project_work_items AS p ON p.tenant = d.tenant AND p.project_id = d.project_id AND p.id = d.prerequisite_id
      WHERE d.tenant = ? AND d.project_id = ? AND d.item_id = ? AND p.state <> 'done'
      LIMIT 1
    `).get(tenant, projectId, id);
  }

  #activeDependent(tenant, projectId, id) {
    return this.#db.prepare(`
      SELECT 1 FROM project_work_item_dependencies AS d
      JOIN project_work_items AS x ON x.tenant = d.tenant AND x.project_id = d.project_id AND x.id = d.item_id
      WHERE d.tenant = ? AND d.project_id = ? AND d.prerequisite_id = ? AND x.state IN ('in_progress', 'done')
      LIMIT 1
    `).get(tenant, projectId, id);
  }

  assignees(tenant, projectId) {
    return eligibleEmployees(this.#db, tenant, projectId);
  }

  listEvents(tenant, projectId, id, { limit = 100, beforeRevision = Number.MAX_SAFE_INTEGER } = {}) {
    const bound = positiveInteger(limit, 'work item event limit', 250);
    const cursor = positiveInteger(beforeRevision, 'work item event cursor');
    if (!this.get(tenant, projectId, id)) return null;
    return this.#db.prepare(`
      SELECT revision, type, timestamp, snapshot FROM project_work_item_events
      WHERE tenant = ? AND project_id = ? AND item_id = ? AND revision < ?
      ORDER BY revision DESC LIMIT ?
    `).all(tenant, projectId, id, cursor, bound).map((event) => ({
      ...event, snapshot: { dependsOn: [], skillVersions: [], ...JSON.parse(event.snapshot) },
    }));
  }

  close() {
    this.#db.close();
  }
}
