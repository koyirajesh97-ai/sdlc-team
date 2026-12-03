import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const threadColumns = `id, project_id AS projectId, title, created_at AS createdAt, updated_at AS updatedAt`;
const messageColumns = `m.id, m.thread_id AS threadId, m.sequence, m.body, m.created_at AS createdAt`;
const assignmentColumns = `
  a.work_item_id AS workItemId, a.work_item_revision AS workItemRevision,
  a.employee_id AS assignedEmployeeId, a.employee_name AS assignedEmployeeName, a.assigned_at AS assignedAt
`;

function text(value, label, max) {
  if (typeof value !== 'string' || value.length > max || !value.trim()) {
    throw new TypeError(`Invalid ${label}.`);
  }
  return value.trim();
}

function id(value, label, max = 128) {
  text(value, label, max);
  return value;
}

function integer(value, label, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new TypeError(`Invalid ${label}.`);
  return value;
}

function messageRow({ workItemId, workItemRevision, assignedEmployeeId, assignedEmployeeName, assignedAt, ...message }) {
  const assignment = workItemId
    ? { workItemId, workItemRevision, assignedEmployeeId, assignedEmployeeName, assignedAt }
    : null;
  return { ...message, author: 'owner', assignment };
}

export class ProjectChatConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProjectChatConflictError';
  }
}

class MissingMessageError extends Error {}

export class ProjectChat {
  #db;
  #clock;
  #workItems;

  constructor(databasePath, { workItems, clock = Date.now } = {}) {
    this.#workItems = workItems;
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS project_chat_threads (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          id TEXT NOT NULL,
          title TEXT NOT NULL,
          last_sequence INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, id),
          FOREIGN KEY (tenant, project_id) REFERENCES projects(tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS project_chat_threads_recent
          ON project_chat_threads(tenant, project_id, updated_at DESC, id DESC);
        CREATE TABLE IF NOT EXISTS project_chat_messages (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          id TEXT NOT NULL,
          sequence INTEGER NOT NULL CHECK (sequence > 0),
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, thread_id, id),
          UNIQUE (tenant, project_id, thread_id, sequence),
          FOREIGN KEY (tenant, project_id, thread_id) REFERENCES project_chat_threads(tenant, project_id, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS project_chat_assignments (
          tenant TEXT NOT NULL,
          project_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          work_item_id TEXT NOT NULL,
          work_item_revision INTEGER NOT NULL,
          employee_id TEXT NOT NULL,
          employee_name TEXT NOT NULL,
          assigned_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, project_id, thread_id, message_id),
          UNIQUE (tenant, project_id, work_item_id),
          FOREIGN KEY (tenant, project_id, thread_id, message_id)
            REFERENCES project_chat_messages(tenant, project_id, thread_id, id),
          FOREIGN KEY (tenant, project_id, work_item_id) REFERENCES project_work_items(tenant, project_id, id),
          FOREIGN KEY (tenant, project_id, work_item_id, work_item_revision)
            REFERENCES project_work_item_events(tenant, project_id, item_id, revision)
        ) STRICT;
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

  #project(tenant, projectId) {
    return this.#db.prepare('SELECT archived_at FROM projects WHERE tenant = ? AND id = ?').get(
      id(tenant, 'tenant ID', 200), id(projectId, 'project ID'),
    );
  }

  #canPost(tenant, projectId) {
    const project = this.#project(tenant, projectId);
    if (project && project.archived_at !== null) throw new ProjectChatConflictError('The project is archived.');
    return !!project;
  }

  createThread(tenant, projectId, { title }) {
    const name = text(title, 'thread title', 160);
    return this.#write(() => {
      if (!this.#canPost(tenant, projectId)) return null;
      const now = this.#clock();
      const row = this.#db.prepare(`
        INSERT INTO project_chat_threads (tenant, project_id, id, title, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) RETURNING ${threadColumns}
      `).get(tenant, projectId, randomUUID(), name, now, now);
      return { ...row };
    });
  }

  getThread(tenant, projectId, threadId) {
    const row = this.#db.prepare(`
      SELECT ${threadColumns} FROM project_chat_threads WHERE tenant = ? AND project_id = ? AND id = ?
    `).get(id(tenant, 'tenant ID', 200), id(projectId, 'project ID'), id(threadId, 'thread ID'));
    return row ? { ...row } : null;
  }

  listThreads(tenant, projectId, { limit = 100 } = {}) {
    const bound = integer(limit, 'thread list limit', 250);
    if (!this.#project(tenant, projectId)) return null;
    return this.#db.prepare(`
      SELECT ${threadColumns} FROM project_chat_threads WHERE tenant = ? AND project_id = ?
      ORDER BY updated_at DESC, id DESC LIMIT ?
    `).all(tenant, projectId, bound).map((row) => ({ ...row }));
  }

  postMessage(tenant, projectId, threadId, { body }) {
    const message = text(body, 'message body', 8000);
    id(threadId, 'thread ID');
    return this.#write(() => {
      const now = this.#clock();
      if (!this.#canPost(tenant, projectId)) return null;
      const next = this.#db.prepare(`
        UPDATE project_chat_threads SET last_sequence = last_sequence + 1, updated_at = ?
        WHERE tenant = ? AND project_id = ? AND id = ? RETURNING last_sequence AS sequence
      `).get(now, tenant, projectId, threadId);
      if (!next) return null;
      const messageId = randomUUID();
      this.#db.prepare(`
        INSERT INTO project_chat_messages (tenant, project_id, thread_id, id, sequence, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(tenant, projectId, threadId, messageId, next.sequence, message, now);
      return { id: messageId, threadId, sequence: next.sequence, body: message, createdAt: now, author: 'owner', assignment: null };
    });
  }

  listMessages(tenant, projectId, threadId, { limit = 100, beforeSequence = Number.MAX_SAFE_INTEGER } = {}) {
    const bound = integer(limit, 'message list limit', 250);
    const cursor = integer(beforeSequence, 'message sequence cursor');
    if (!this.getThread(tenant, projectId, threadId)) return null;
    return this.#db.prepare(`
      SELECT ${messageColumns}, ${assignmentColumns} FROM project_chat_messages AS m
      LEFT JOIN project_chat_assignments AS a ON a.tenant = m.tenant AND a.project_id = m.project_id
        AND a.thread_id = m.thread_id AND a.message_id = m.id
      WHERE m.tenant = ? AND m.project_id = ? AND m.thread_id = ? AND m.sequence < ?
      ORDER BY m.sequence DESC LIMIT ?
    `).all(tenant, projectId, threadId, cursor, bound).map(messageRow);
  }

  createWorkItem(tenant, projectId, threadId, messageId, spec) {
    id(tenant, 'tenant ID', 200);
    id(projectId, 'project ID');
    id(threadId, 'thread ID');
    id(messageId, 'message ID');
    const employeeId = id(spec?.assignedEmployeeId, 'assigned employee ID');
    if (!this.#workItems) throw new ProjectChatConflictError('Work item assignment is unavailable.');
    let assignment;
    try {
      const item = this.#workItems.create(tenant, projectId, spec, {
        onCreate: (db, record) => {
          const message = db.prepare(`
            SELECT 1 FROM project_chat_messages WHERE tenant = ? AND project_id = ? AND thread_id = ? AND id = ?
          `).get(tenant, projectId, threadId, messageId);
          if (!message) throw new MissingMessageError();
          const linked = db.prepare(`
            SELECT 1 FROM project_chat_assignments WHERE tenant = ? AND project_id = ? AND thread_id = ? AND message_id = ?
          `).get(tenant, projectId, threadId, messageId);
          if (linked) throw new ProjectChatConflictError('This message already has a work item.');
          if (record.assignedEmployeeId !== employeeId) {
            throw new ProjectChatConflictError('The work item was not assigned to the selected employee.');
          }
          assignment = {
            workItemId: record.id, workItemRevision: record.revision,
            assignedEmployeeId: record.assignedEmployeeId, assignedEmployeeName: record.assignedEmployeeName,
            assignedAt: record.createdAt,
          };
          db.prepare(`
            INSERT INTO project_chat_assignments (
              tenant, project_id, thread_id, message_id, work_item_id, work_item_revision,
              employee_id, employee_name, assigned_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(tenant, projectId, threadId, messageId, assignment.workItemId, assignment.workItemRevision,
            assignment.assignedEmployeeId, assignment.assignedEmployeeName, assignment.assignedAt);
        },
      });
      return item ? { item, assignment } : null;
    } catch (error) {
      if (error instanceof MissingMessageError) return null;
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
