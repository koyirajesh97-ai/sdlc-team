import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { PlanningConflictError, PlanningRegistry } from './planning.mjs';
import { ProjectRegistry } from './projects.mjs';
import { WorkItemRegistry } from './work-items.mjs';

const owner = 'owner';
const sprintDates = { startsOn: '2028-02-29', endsOn: '2028-03-08' };
const makeSprint = { name: 'First iteration', goal: 'Find a book', ...sprintDates };

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-planning-'));
  const file = join(dir, 'planning.db');
  const projects = new ProjectRegistry(file);
  const items = new WorkItemRegistry(file);
  const planning = new PlanningRegistry(file);
  const connections = [projects, items, planning];
  t.after(() => {
    for (const connection of connections.reverse()) connection.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const project = projects.create(owner, { name: 'Library' });
  const item = items.create(owner, project.id, { title: 'Find a book', kind: 'story' });
  function reopen() {
    const registry = new PlanningRegistry(file);
    connections.push(registry);
    return registry;
  }
  return { projects, project, items, item, planning, reopen, file, connections };
}

test('sprints persist their dates and membership and use optimistic updates', (t) => {
  const { project, item, planning, reopen } = setup(t);
  const sprint = planning.createSprint(owner, project.id, makeSprint);
  assert.deepEqual(sprint.itemIds, []);
  const changed = planning.updateSprint(owner, project.id, sprint.id, sprint.revision, {
    itemIds: [item.id, item.id], status: 'active',
  });
  assert.equal(changed.revision, 2);
  assert.equal(changed.status, 'active');
  assert.deepEqual(changed.itemIds, [item.id]);
  assert.deepEqual(reopen().listSprints(owner, project.id), [changed]);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, { itemIds: [] }), /revision changed/);
  const complete = planning.updateSprint(owner, project.id, sprint.id, 2, { status: 'completed' });
  assert.deepEqual(complete.itemIds, [item.id]);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 3, { itemIds: [] }), /sprint is closed/);
});

test('invalid dates and transitions cannot change sprint state or membership', (t) => {
  const { project, item, planning } = setup(t);
  for (const startsOn of ['2027-02-29', '2028-02-30', '2028-2-02', '0000-01-01', '2028-03-09']) {
    assert.throws(() => planning.createSprint(owner, project.id, { ...makeSprint, startsOn }), TypeError);
  }
  const sprint = planning.createSprint(owner, project.id, makeSprint);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, { status: 'completed' }), /transition/);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, {
    itemIds: [item.id], endsOn: '2028-02-28',
  }), TypeError);
  assert.deepEqual(planning.listSprints(owner, project.id), [sprint]);
});

test('membership and all planning reads and writes remain tenant and project scoped', (t) => {
  const { projects, project, items, item, planning } = setup(t);
  const other = projects.create(owner, { name: 'Other project' });
  const otherTenant = projects.create('another', { name: 'Other tenant' });
  const outside = items.create(owner, other.id, { title: 'Outside', kind: 'task' });
  const privateItem = items.create('another', otherTenant.id, { title: 'Private', kind: 'task' });
  const sprint = planning.createSprint(owner, project.id, { ...makeSprint, itemIds: [item.id] });
  for (const invalid of [outside.id, privateItem.id]) {
    assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, { itemIds: [invalid] }),
      /unavailable in this project/);
  }
  assert.equal(planning.listSprints('another', project.id), null);
  assert.equal(planning.listMilestones('another', project.id), null);
  assert.equal(planning.updateSprint(owner, other.id, sprint.id, 1, { goal: 'Wrong project' }), null);
  assert.deepEqual(planning.listSprints(owner, project.id), [sprint]);
});

test('roadmap milestones sort by target date and archive preserves read-only plans', (t) => {
  const { projects, project, planning } = setup(t);
  const sprint = planning.createSprint(owner, project.id, makeSprint);
  const launch = planning.createMilestone(owner, project.id, { title: 'Launch', targetDate: '2028-03-09' });
  const beta = planning.createMilestone(owner, project.id, { title: 'Beta', targetDate: '2028-03-01' });
  assert.deepEqual(planning.listMilestones(owner, project.id).map(({ title }) => title), ['Beta', 'Launch']);
  const reached = planning.updateMilestone(owner, project.id, beta.id, beta.revision, {
    status: 'reached', description: 'Feedback flow verified',
  });
  assert.equal(reached.revision, 2);
  assert.throws(() => planning.updateMilestone(owner, project.id, beta.id, 1, { title: 'Stale' }), /revision changed/);
  assert.throws(() => planning.updateMilestone(owner, project.id, beta.id, 2, { status: 'planned' }), /milestone is closed/);
  projects.archive(owner, project.id, project.revision);
  assert.throws(() => planning.updateMilestone(owner, project.id, launch.id, 1, { status: 'reached' }), PlanningConflictError);
  assert.throws(() => planning.createSprint(owner, project.id, makeSprint), /project is archived/);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, { status: 'active' }), /project is archived/);
  assert.deepEqual(planning.listMilestones(owner, project.id), [reached, launch]);
  assert.deepEqual(planning.listSprints(owner, project.id), [sprint]);
});

test('membership changes roll back if the sprint revision cannot be saved', (t) => {
  const { project, item, planning, file, connections } = setup(t);
  const sprint = planning.createSprint(owner, project.id, makeSprint);
  const db = new DatabaseSync(file);
  connections.push(db);
  db.exec(`
    CREATE TRIGGER test_reject_sprint_revision BEFORE UPDATE ON project_sprints
    BEGIN SELECT RAISE(ABORT, 'Cannot record sprint revision'); END;
  `);
  assert.throws(() => planning.updateSprint(owner, project.id, sprint.id, 1, { itemIds: [item.id] }),
    /Cannot record sprint revision/);
  assert.deepEqual(planning.listSprints(owner, project.id), [sprint]);
});
