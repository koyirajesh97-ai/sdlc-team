import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ProjectRegistry } from './projects.mjs';
import { EmployeeStore } from './employees.mjs';
import { WorkItemConflictError, WorkItemRegistry } from './work-items.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-work-items-'));
  const path = join(dir, 'work-items.sqlite');
  const projects = new ProjectRegistry(path);
  const connections = [projects];
  t.after(() => {
    for (const connection of connections.reverse()) connection.close();
    rmSync(dir, { force: true, recursive: true });
  });
  let now = 1;
  function open() {
    const registry = new WorkItemRegistry(path, { clock: () => now++ });
    connections.push(registry);
    return registry;
  }
  return { path, projects, open, connections };
}

test('creates durable epics, stories, tasks and bugs with scoped hierarchy filters', (t) => {
  const { projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const items = open();
  const epic = items.create('owner', projectId, { kind: 'epic', title: ' Catalog ' });
  const story = items.create('owner', projectId, {
    kind: 'story', title: 'Find a book', parentId: epic.id,
    acceptanceCriteria: [' A known title is returned. '],
  });
  const task = items.create('owner', projectId, { kind: 'task', title: 'Index entries', parentId: story.id });
  const bug = items.create('owner', projectId, {
    kind: 'bug', title: 'Exact lookup skips results', priority: 'high', parentId: task.id,
  });
  assert.deepEqual(epic, {
    id: epic.id, projectId, parentId: null, kind: 'epic', title: 'Catalog', description: '',
    acceptanceCriteria: [], priority: 'normal', state: 'todo', revision: 1, createdAt: 1, updatedAt: 1, assignedEmployeeId: null, assignedEmployeeName: null,
  });
  assert.deepEqual(story.acceptanceCriteria, ['A known title is returned.']);
  const reopened = open();
  assert.deepEqual(reopened.get('owner', projectId, bug.id), bug);
  assert.deepEqual(reopened.list('owner', projectId, { parentId: story.id }), [task]);
  assert.deepEqual(reopened.list('owner', projectId, { parentId: null }), [epic]);
  assert.deepEqual(reopened.list('owner', projectId, { kind: 'story', state: 'todo' }), [story]);
  assert.deepEqual(reopened.list('owner', projectId, { state: 'blocked' }), []);
  assert.deepEqual(reopened.list('owner', projectId, { limit: 2 }), [bug, task]);
});

test('scopes all operations and rejects unavailable or incompatible parents', (t) => {
  const { projects, open } = fixture(t);
  const first = projects.create('owner', { name: 'First' });
  const second = projects.create('owner', { name: 'Second' });
  const registry = open();
  const item = registry.create('owner', first.id, { kind: 'task', title: 'Scoped' });
  assert.equal(registry.get('another-owner', first.id, item.id), null);
  assert.equal(registry.get('owner ', first.id, item.id), null);
  assert.equal(registry.get('owner', second.id, item.id), null);
  assert.equal(registry.list('another-owner', first.id), null);
  assert.equal(registry.listEvents('another-owner', first.id, item.id), null);
  assert.equal(registry.update('another-owner', first.id, item.id, 1, { priority: 'urgent' }), null);
  assert.equal(registry.transition('owner', second.id, item.id, 1, 'in_progress'), null);
  assert.equal(registry.create('another-owner', first.id, { kind: 'epic', title: 'Other' }), null);
  assert.throws(() => registry.create('owner', second.id, {
    kind: 'bug', title: 'Cross-project child', parentId: item.id,
  }), WorkItemConflictError);
  assert.throws(() => registry.create('owner', first.id, {
    kind: 'story', title: 'Invalid child', parentId: item.id,
  }), WorkItemConflictError);
  assert.deepEqual(registry.list('owner', second.id), []);
});

test('uses revision checks for mutations, validates transitions, and preserves archived history', (t) => {
  const { projects, open } = fixture(t);
  const project = projects.create('owner', { name: 'Library' });
  const writer = open();
  const peer = open();
  const created = writer.create('owner', project.id, {
    kind: 'task', title: 'Build', acceptanceCriteria: ['Old criterion.'],
  });
  const change = peer.update('owner', project.id, created.id, 1, {
    description: 'New description', acceptanceCriteria: ['New criterion.'], priority: 'high',
  });
  assert.throws(() => writer.update('owner', project.id, created.id, 1, { title: 'Stale' }), WorkItemConflictError);
  assert.throws(() => writer.transition('owner', project.id, created.id, 2, 'done'), WorkItemConflictError);
  const active = writer.transition('owner', project.id, created.id, 2, 'in_progress');
  const done = writer.transition('owner', project.id, created.id, active.revision, 'done');
  assert.equal(done.revision, 4);
  assert.equal(done.state, 'done');
  assert.equal(done.description, 'New description');
  projects.archive('owner', project.id, project.revision);
  assert.throws(() => writer.transition('owner', project.id, created.id, 4, 'todo'), WorkItemConflictError);
  assert.throws(() => writer.create('owner', project.id, { kind: 'task', title: 'Archived' }), WorkItemConflictError);

  assert.deepEqual(peer.listEvents('owner', project.id, created.id), [
    { revision: 4, type: 'transitioned', timestamp: done.updatedAt, snapshot: done },
    { revision: 3, type: 'transitioned', timestamp: active.updatedAt, snapshot: active },
    { revision: 2, type: 'updated', timestamp: change.updatedAt, snapshot: change },
    { revision: 1, type: 'created', timestamp: created.updatedAt, snapshot: created },
  ]);
  assert.equal(peer.listEvents('owner', project.id, created.id, { beforeRevision: 3, limit: 1 })[0].revision, 2);
  assert.deepEqual(peer.list('owner', project.id), [done]);
});

test('rolls back work changes when an event cannot be recorded', (t) => {
  const { path, projects, open, connections } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const items = open();
  const item = items.create('owner', projectId, { kind: 'task', title: 'Persist' });
  const db = new DatabaseSync(path);
  connections.push(db);
  db.exec(`
    CREATE TRIGGER test_reject_work_event BEFORE INSERT ON project_work_item_events
    BEGIN SELECT RAISE(ABORT, 'Cannot record event'); END;
  `);
  assert.throws(() => items.update('owner', projectId, item.id, 1, { title: 'Lost' }), /Cannot record event/);
  assert.deepEqual(items.get('owner', projectId, item.id), item);
  assert.throws(() => items.create('owner', projectId, { kind: 'task', title: 'Lost new task' }), /Cannot record event/);
  assert.deepEqual(items.list('owner', projectId), [item]);
});

test('rejects invalid work-item creation, update, and listing inputs', (t) => {
  const { projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const items = open();
  const create = (fields) => items.create('owner', projectId, { kind: 'task', title: 'Test', ...fields });
  for (const fields of [
    { kind: 'feature' }, { kind: ['task'] }, { title: '' }, { priority: 'later' },
    { acceptanceCriteria: [null] }, { acceptanceCriteria: Array(21).fill('Too many') },
  ]) {
    assert.throws(() => create(fields), TypeError);
  }
  const { id } = create({});
  assert.throws(() => items.update('owner', projectId, id, '1', { title: 'Revision' }), TypeError);
  assert.throws(() => items.update('owner', projectId, id, 1, {}), TypeError);
  assert.throws(() => items.transition('owner', projectId, id, 1, 'ready'), TypeError);
  assert.throws(() => items.list('owner', projectId, { limit: 251 }), TypeError);
  assert.throws(() => items.listEvents('owner', projectId, id, { beforeRevision: 0 }), TypeError);
});

test('assignment requires available project membership and preserves the offboarded employee in history', (t) => {
  const { path, projects, open, connections } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const employees = new EmployeeStore(path, { validateRole: () => true });
  connections.push(employees);
  const profile = { name: 'Morgan', department: 'Catalog', roleId: 'reviewer', roleVersion: 1 };
  const member = employees.create('owner', { ...profile, projectIds: [projectId] });
  const outsider = employees.create('owner', profile);
  const otherTenant = employees.create('other', { ...profile, projectIds: [projectId] });
  const onLeave = employees.create('owner', { ...profile, status: 'leave', projectIds: [projectId] });
  const items = open();
  const task = items.create('owner', projectId, { kind: 'task', title: 'Review a title' });
  assert.deepEqual(items.assignees('owner', projectId).map(({ id }) => id), [member.id]);
  for (const id of [outsider.id, otherTenant.id, onLeave.id]) {
    assert.throws(() => items.update('owner', projectId, task.id, 1, { assignedEmployeeId: id }), WorkItemConflictError);
  }
  const assigned = items.update('owner', projectId, task.id, 1, { assignedEmployeeId: member.id });
  assert.equal(assigned.assignedEmployeeName, 'Morgan');
  employees.offboard('owner', member.id, 1);
  assert.deepEqual(items.assignees('owner', projectId), []);
  assert.throws(() => items.update('owner', projectId, task.id, 2, { assignedEmployeeId: member.id }), WorkItemConflictError);
  const replacement = employees.create('owner', { ...profile, name: 'Alex', projectIds: [projectId] });
  const reassigned = items.update('owner', projectId, task.id, 2, { assignedEmployeeId: replacement.id });
  assert.equal(reassigned.assignedEmployeeName, 'Alex');
  assert.throws(() => items.update('owner', projectId, task.id, 2, { assignedEmployeeId: null }), WorkItemConflictError);
  const cleared = items.update('owner', projectId, task.id, 3, { assignedEmployeeId: null });
  assert.equal(cleared.assignedEmployeeId, null);
  assert.deepEqual(items.listEvents('owner', projectId, task.id).map(({ snapshot }) => snapshot.assignedEmployeeId),
    [null, replacement.id, member.id, null]);
});

test('additive assignment migration keeps existing work items and event history', (t) => {
  const { path, projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Existing project' });
  const items = open();
  const task = items.create('owner', projectId, { kind: 'task', title: 'Existing task' });
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`
      ALTER TABLE project_work_items DROP COLUMN assigned_employee_id;
      ALTER TABLE project_work_items DROP COLUMN assigned_employee_name;
    `);
  } finally {
    legacy.close();
  }
  const migrated = open();
  assert.deepEqual(migrated.get('owner', projectId, task.id), task);
  assert.equal(migrated.listEvents('owner', projectId, task.id)[0].type, 'created');
});
