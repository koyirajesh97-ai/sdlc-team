import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ProjectRegistry } from './projects.mjs';
import { EmployeeStore } from './employees.mjs';
import { INTAKE_KIND } from './intake.mjs';
import { SkillRegistry } from './skills-registry.mjs';
import { TaskStore } from './store.mjs';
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
    acceptanceCriteria: [], priority: 'normal', state: 'todo', revision: 1, createdAt: 1, updatedAt: 1,
    assignedEmployeeId: null, assignedEmployeeName: null, dependsOn: [], skillVersions: [],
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

test('additive assignment and skill migration keeps existing work items and event history', (t) => {
  const { path, projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Existing project' });
  const items = open();
  const task = items.create('owner', projectId, { kind: 'task', title: 'Existing task' });
  const legacy = new DatabaseSync(path);
  try {
    legacy.exec(`
      ALTER TABLE project_work_items DROP COLUMN assigned_employee_id;
      ALTER TABLE project_work_items DROP COLUMN assigned_employee_name;
      ALTER TABLE project_work_items DROP COLUMN skill_versions;
      UPDATE project_work_item_events SET snapshot = json_remove(snapshot, '$.skillVersions');
    `);
  } finally {
    legacy.close();
  }
  const migrated = open();
  assert.deepEqual(migrated.get('owner', projectId, task.id), task);
  const [event] = migrated.listEvents('owner', projectId, task.id);
  assert.equal(event.type, 'created');
  assert.deepEqual(event.snapshot, task);
});

const plan = {
  vision: 'Make the catalogue useful',
  backlog: [
    { title: 'Find a title', description: 'Search by title.', acceptanceCriteria: ['Known titles appear.'] },
    { title: 'Save a title', description: 'Bookmark a match.', acceptanceCriteria: ['The bookmark persists.'] },
  ],
};

function intakeFixture(t) {
  const context = fixture(t);
  const store = new TaskStore(context.path);
  context.connections.push(store);
  function completed(tenant, output = plan, kind = INTAKE_KIND) {
    const { id } = store.create(tenant, { kind, input: { idea: 'Create a catalogue' } });
    const claim = store.claim(tenant, { kind });
    assert.equal(claim.id, id);
    return store.complete(tenant, id, claim.leaseToken, output);
  }
  return { ...context, store, completed };
}

test('imports completed intake stories and returns the same persistent receipt on retry', (t) => {
  const { projects, open, completed } = intakeFixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const intake = completed('owner');
  const registry = open();
  const receipt = registry.importIntake('owner', projectId, intake.id);
  assert.deepEqual(receipt, { projectId, intakeId: intake.id, importedAt: 1, storyIds: receipt.storyIds });
  assert.equal(receipt.storyIds.length, 2);
  for (const [index, id] of receipt.storyIds.entries()) {
    const item = registry.get('owner', projectId, id);
    assert.equal(item.kind, 'story');
    assert.equal(item.state, 'todo');
    assert.equal(item.title, plan.backlog[index].title);
    assert.equal(item.description, plan.backlog[index].description);
    assert.deepEqual(item.acceptanceCriteria, plan.backlog[index].acceptanceCriteria);
    assert.deepEqual(registry.listEvents('owner', projectId, id).map(({ type }) => type), ['created']);
  }
  const reopened = open();
  assert.deepEqual(reopened.importIntake('owner', projectId, intake.id), receipt);
  assert.equal(reopened.list('owner', projectId, { kind: 'story' }).length, 2);
});

test('import enforces tenant, kind, completion, archive, and story validation', (t) => {
  const { projects, open, completed, store } = intakeFixture(t);
  const project = projects.create('owner', { name: 'Library' });
  const registry = open();
  const other = completed('other');
  const good = completed('owner');
  const different = completed('owner', plan, 'test-only-kind');
  const malformed = completed('owner', { backlog: [plan.backlog[0], { ...plan.backlog[1], title: 'x'.repeat(161) }] });
  const pending = store.create('owner', { kind: INTAKE_KIND, input: { idea: 'Pending intake' } });
  assert.equal(registry.importIntake('owner', project.id, other.id), null);
  assert.equal(registry.importIntake('owner', project.id, different.id), null);
  assert.equal(registry.importIntake('other', project.id, good.id), null);
  assert.throws(() => registry.importIntake('owner', project.id, pending.id), /not completed successfully/);
  assert.throws(() => registry.importIntake('owner', project.id, malformed.id), /cannot be imported/);
  projects.archive('owner', project.id, project.revision);
  assert.throws(() => registry.importIntake('owner', project.id, good.id), /project is archived/);
  assert.deepEqual(registry.list('owner', project.id), []);
});

test('a failed import rolls back every story and can be retried safely', (t) => {
  const { path, projects, open, completed, connections } = intakeFixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const intake = completed('owner');
  const registry = open();
  const db = new DatabaseSync(path);
  connections.push(db);
  db.exec(`
    CREATE TRIGGER test_reject_import BEFORE INSERT ON project_work_item_events
    WHEN json_extract(NEW.snapshot, '$.title') = 'Save a title'
    BEGIN SELECT RAISE(ABORT, 'Cannot record second event'); END;
  `);
  assert.throws(() => registry.importIntake('owner', projectId, intake.id), /Cannot record second event/);
  assert.deepEqual(registry.list('owner', projectId), []);
  assert.equal(db.prepare('SELECT count(*) AS count FROM project_intake_imports').get().count, 0);
  db.exec('DROP TRIGGER test_reject_import');
  assert.equal(registry.importIntake('owner', projectId, intake.id).storyIds.length, 2);
});

test('prerequisites stay scoped to the project and reject self-edges and transitive cycles', (t) => {
  const { projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const { id: otherId } = projects.create('owner', { name: 'Other' });
  const { id: privateId } = projects.create('other', { name: 'Private' });
  const registry = open();
  const create = (title, dependsOn = []) =>
    registry.create('owner', projectId, { kind: 'task', title, dependsOn });
  const root = create('Root');
  const middle = create('Middle', [root.id, root.id]);
  const leaf = create('Leaf', [middle.id]);
  const outside = registry.create('owner', otherId, { kind: 'task', title: 'Outside' });
  const privateItem = registry.create('other', privateId, { kind: 'task', title: 'Private' });
  assert.deepEqual(middle.dependsOn, [root.id]);
  assert.throws(() => registry.update('owner', projectId, root.id, 1, { dependsOn: [root.id] }), /cycle/);
  assert.throws(() => registry.update('owner', projectId, root.id, 1, { dependsOn: [leaf.id] }), /cycle/);
  for (const id of [outside.id, privateItem.id]) {
    assert.throws(() => create('Wrong scope', [id]), /unavailable in this project/);
  }
  assert.equal(registry.list('owner', projectId).length, 3);
  const updated = registry.update('owner', projectId, leaf.id, 1, { dependsOn: [] });
  assert.deepEqual(updated.dependsOn, []);
  assert.deepEqual(open().listEvents('owner', projectId, leaf.id).map(({ snapshot }) => snapshot.dependsOn),
    [[], [middle.id]]);
  assert.throws(() => registry.update('owner', projectId, leaf.id, 1, { dependsOn: [root.id] }), /revision changed/);
  assert.deepEqual(registry.get('owner', projectId, leaf.id).dependsOn, []);
});

test('only done prerequisites unlock work and remain done while dependents are active or done', (t) => {
  const { projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const registry = open();
  const create = (title, dependsOn = []) =>
    registry.create('owner', projectId, { kind: 'task', title, dependsOn });
  const design = create('Design');
  const pending = create('Other prerequisite');
  const build = create('Build', [design.id]);
  const transition = (item, state) => registry.transition('owner', projectId, item.id, item.revision, state);
  assert.throws(() => transition(build, 'in_progress'), /Complete all prerequisites/);
  const doneDesign = transition(transition(design, 'in_progress'), 'done');
  const started = transition(build, 'in_progress');
  assert.throws(() => registry.update('owner', projectId, build.id, started.revision, { dependsOn: [pending.id] }),
    /Complete all prerequisites/);
  assert.throws(() => transition(doneDesign, 'todo'), /dependent work/);
  const doneBuild = transition(started, 'done');
  assert.throws(() => registry.update('owner', projectId, build.id, doneBuild.revision, { dependsOn: [pending.id] }),
    /Complete all prerequisites/);
  assert.throws(() => transition(doneDesign, 'todo'), /dependent work/);
  transition(doneBuild, 'todo');
  transition(doneDesign, 'todo');
  assert.throws(() => transition(registry.get('owner', projectId, build.id), 'in_progress'),
    /Complete all prerequisites/);
});

test('dependency edges roll back when their revision event fails', (t) => {
  const { projects, path, open, connections } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Library' });
  const registry = open();
  const lead = registry.create('owner', projectId, { kind: 'task', title: 'First' });
  const follow = registry.create('owner', projectId, { kind: 'task', title: 'Second' });
  const db = new DatabaseSync(path);
  connections.push(db);
  db.exec(`
    CREATE TRIGGER test_reject_dependency_events BEFORE INSERT ON project_work_item_events
    BEGIN SELECT RAISE(ABORT, 'Cannot write event'); END;
  `);
  assert.throws(() => registry.update('owner', projectId, follow.id, 1, { dependsOn: [lead.id] }), /Cannot write event/);
  assert.deepEqual(registry.get('owner', projectId, follow.id), follow);
});

test('pins exact tenant skill versions and preserves history across publishing and rollback', (t) => {
  const { path, projects, open, connections } = fixture(t);
  const project = projects.create('owner', { name: 'Release notes' });
  const items = open();
  const skills = new SkillRegistry(path);
  connections.push(skills);
  const task = items.create('owner', project.id, { kind: 'task', title: 'Write release notes' });
  const skillId = 'release-notes';
  const source = '# Release notes\n\nInclude verified changes.';
  const first = { id: skillId, version: 1 };
  const second = { id: skillId, version: 2 };
  const setPins = (revision, skillVersions, registry = items) =>
    registry.update('owner', project.id, task.id, revision, { skillVersions });

  skills.createDraft('other-tenant', skillId, 0, source);
  skills.evaluate('other-tenant', skillId, 1, 1);
  skills.publish('other-tenant', skillId, 2, 1);
  assert.throws(() => setPins(task.revision, [first]), WorkItemConflictError);
  skills.createDraft('owner', skillId, 0, source);
  assert.throws(() => setPins(task.revision, [first]), WorkItemConflictError);
  skills.evaluate('owner', skillId, 1, 1);
  assert.throws(() => setPins(task.revision, [first]), WorkItemConflictError);
  skills.publish('owner', skillId, 2, 1);
  const pinned = setPins(task.revision, [first]);
  assert.deepEqual(pinned.skillVersions, [first]);
  assert.equal(items.update('other-tenant', project.id, task.id, pinned.revision, { skillVersions: [first] }), null);
  assert.throws(() => setPins(task.revision, [], open()), WorkItemConflictError);

  skills.createDraft('owner', skillId, 3, '# Release notes\n\nInclude verified dates.');
  skills.evaluate('owner', skillId, 4, 2);
  skills.publish('owner', skillId, 5, 2);
  assert.deepEqual(open().get('owner', project.id, task.id).skillVersions, [first]);
  const retained = setPins(pinned.revision, [first]);
  const updated = items.update('owner', project.id, task.id, retained.revision, { title: 'Update release notes' });
  assert.deepEqual(updated.skillVersions, [first]);
  const changed = setPins(updated.revision, [second]);
  assert.deepEqual(changed.skillVersions, [second]);
  assert.throws(() => setPins(changed.revision, [first]), WorkItemConflictError);
  skills.rollback('owner', skillId, 6, 1);
  const retainedAfterRollback = setPins(changed.revision, [second]);
  assert.deepEqual(retainedAfterRollback.skillVersions, [second]);
  const started = items.transition('owner', project.id, task.id, retainedAfterRollback.revision, 'in_progress');
  assert.deepEqual(started.skillVersions, [second]);
  const cleared = setPins(started.revision, []);
  assert.throws(() => setPins(cleared.revision, [second]), WorkItemConflictError);
  const restored = setPins(cleared.revision, [first]);

  assert.deepEqual(restored.skillVersions, [first]);
  assert.deepEqual(items.list('owner', project.id)[0].skillVersions, [first]);
  assert.deepEqual(open().listEvents('owner', project.id, task.id).map(({ snapshot }) => snapshot.skillVersions),
    [[first], [], [second], [second], [second], [first], [first], [first], []]);
});

test('rejects malformed pins and reports unavailable skill registries without a partial edit', (t) => {
  const { projects, open } = fixture(t);
  const { id: projectId } = projects.create('owner', { name: 'Release notes' });
  const items = open();
  const task = items.create('owner', projectId, { kind: 'task', title: 'Write release notes' });
  const pin = { id: 'release-notes', version: 1 };
  const update = (skillVersions) =>
    items.update('owner', projectId, task.id, task.revision, { title: 'Lost edit', skillVersions });
  for (const invalid of [null, [pin, pin], [{ id: pin.id, version: '1' }], [{ ...pin, permission: true }]]) {
    assert.throws(() => update(invalid), TypeError);
  }
  assert.throws(() => update([pin]), WorkItemConflictError);
  assert.deepEqual(items.get('owner', projectId, task.id), task);
});
