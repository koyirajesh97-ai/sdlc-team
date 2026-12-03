import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EmployeeStore } from './employees.mjs';
import { ProjectActivity } from './project-activity.mjs';
import { routeProjectActivity } from './project-activity-api.mjs';
import { ProjectRegistry } from './projects.mjs';
import { WorkItemRegistry } from './work-items.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-project-activity-'));
  const db = join(dir, 'activity.sqlite');
  const clock = () => 1001;
  const projects = new ProjectRegistry(db, { clock });
  const employees = new EmployeeStore(db, { clock, validateRole: () => true });
  const work = new WorkItemRegistry(db, { clock });
  const activity = new ProjectActivity(db);
  t.after(() => {
    activity.close();
    work.close();
    employees.close();
    projects.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { projects, employees, work, activity };
}

test('reports recorded work, decisions, and assignment changes without free text', t => {
  const { projects, employees, work, activity } = fixture(t);
  const tenant = 'team-a';
  const project = projects.create(tenant, { name: 'Sensitive project name' });
  const item = work.create(tenant, project.id, {
    kind: 'story', title: 'Sensitive task title', description: 'Sensitive task description',
  });
  const employee = employees.create(tenant, {
    roleId: 'developer', roleVersion: 1, name: 'Sensitive employee name', department: 'Engineering',
    projectIds: [project.id],
  });
  let changed = work.update(tenant, project.id, item.id, 1, { assignedEmployeeId: employee.id });
  changed = work.transition(tenant, project.id, item.id, changed.revision, 'in_progress');
  work.update(tenant, project.id, item.id, changed.revision, { assignedEmployeeId: null });
  const { decision } = projects.addDecision(tenant, project.id, project.revision, {
    title: 'Sensitive decision title', body: 'Sensitive decision content',
  });

  const { events, nextCursor } = activity.list(tenant, project.id);
  const event = (revision, type, properties) => ({ referenceId: item.id, revision, timestamp: 1001, type, ...properties });
  assert.deepEqual(events, [
    event(4, 'work_item_updated', { state: 'in_progress', assignment: { fromEmployeeId: employee.id, toEmployeeId: null } }),
    event(3, 'work_item_transitioned', { state: 'in_progress', previousState: 'todo' }),
    event(2, 'work_item_updated', { state: 'todo', assignment: { fromEmployeeId: null, toEmployeeId: employee.id } }),
    event(1, 'work_item_created', { state: 'todo' }),
    { referenceId: decision.id, revision: decision.revision, timestamp: 1001, type: 'decision_recorded' },
  ]);
  assert.equal(nextCursor, null);
  assert.doesNotMatch(JSON.stringify(events), /Sensitive/);
});

test('collection uses a bounded, project-scoped cursor with stable timestamp ties', t => {
  const { projects, work, activity } = fixture(t);
  const tenant = 'team-a';
  const project = projects.create(tenant, { name: 'A' });
  const otherProject = projects.create(tenant, { name: 'B' });
  const foreignProject = projects.create('team-b', { name: 'C' });
  work.create(tenant, project.id, { kind: 'task', title: 'First' });
  work.create(tenant, project.id, { kind: 'task', title: 'Second' });
  work.create(tenant, otherProject.id, { kind: 'task', title: 'Different project' });
  work.create('team-b', foreignProject.id, { kind: 'task', title: 'Different tenant' });
  projects.addDecision(tenant, project.id, 1, { title: 'One', body: 'Body one.' });
  projects.addDecision(tenant, project.id, 2, { title: 'Two', body: 'Body two.' });

  const first = activity.list(tenant, project.id, { limit: 1 });
  assert.equal(first.events.length, 1);
  assert.ok(first.nextCursor);
  const second = activity.list(tenant, project.id, { limit: 2, cursor: first.nextCursor });
  const third = activity.list(tenant, project.id, { limit: 2, cursor: second.nextCursor });
  assert.equal(third.nextCursor, null);
  assert.deepEqual([...first.events, ...second.events, ...third.events], activity.list(tenant, project.id).events);
  assert.equal(activity.list(tenant, project.id).events.length, 4);
  assert.throws(() => activity.list(tenant, otherProject.id, { cursor: first.nextCursor }), TypeError);
  assert.equal(activity.list('team-b', project.id, { cursor: first.nextCursor }), null);
  assert.throws(() => activity.list(tenant, project.id, { limit: 101 }), TypeError);
  assert.throws(() => activity.list(tenant, project.id, { cursor: 'invalid' }), TypeError);
});

test('route accepts only project activity GETs and returns scoped statuses', t => {
  const { projects, activity } = fixture(t);
  const tenant = 'team-a';
  const project = projects.create(tenant, { name: 'A' });
  const req = { activity, tenant, pathname: '/api/projects/' + project.id + '/activity', method: 'GET' };
  assert.deepEqual(routeProjectActivity(req), { status: 200, data: { events: [], nextCursor: null } });
  assert.equal(routeProjectActivity({ ...req, method: 'POST' }), null);
  assert.equal(routeProjectActivity({ ...req, tenant: 'team-b' }).status, 404);
  assert.equal(routeProjectActivity({ ...req, searchParams: new URLSearchParams('limit=NaN') }).status, 400);
  assert.equal(routeProjectActivity({ ...req, searchParams: new URLSearchParams('cursor=') }).status, 400);
});
