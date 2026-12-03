import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ProjectConflictError, ProjectRegistry } from './projects.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-projects-'));
  const databases = [];
  t.after(() => {
    for (const database of databases.reverse()) database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const databasePath = join(directory, 'projects.sqlite');
  let now = 0;
  const open = () => {
    const projects = new ProjectRegistry(databasePath, { clock: () => now++ });
    databases.push(projects);
    return projects;
  };
  return { databasePath, open, databases };
}

test('creates, lists and reads durable project records within the owning tenant', (t) => {
  const { open } = fixture(t);
  const project = open().create('company-a', { name: ' Plan ', description: ' First project ' });
  assert.deepEqual(project, {
    id: project.id, name: 'Plan', description: 'First project', revision: 1,
    createdAt: 0, updatedAt: 0, archivedAt: null,
  });
  const later = open();
  assert.deepEqual(later.get('company-a', project.id), project);
  assert.deepEqual(later.list('company-a'), [project]);
  assert.deepEqual(later.list('company-b'), []);
  assert.equal(later.get('company-b', project.id), null);
  assert.equal(later.get('company-a ', project.id), null);
  assert.equal(later.get('company-a', `${project.id} `), null);
  assert.equal(later.update('company-b', project.id, 1, { name: 'Hidden' }), null);
  assert.equal(later.archive('company-b', project.id, 1), null);
  assert.equal(later.addDecision('company-b', project.id, 1, { title: 'Hidden', body: 'Hidden' }), null);
  assert.equal(later.listDecisions('company-b', project.id), null);
});

test('one connection can update a revision and the other rejects stale writers', (t) => {
  const { open } = fixture(t);
  const first = open();
  const second = open();
  const { id, revision } = first.create('company', { name: 'Initial', description: 'Initial description' });
  const updated = second.update('company', id, revision, { description: '' });
  assert.equal(updated.revision, 2);
  assert.equal(updated.description, '');
  assert.equal(updated.name, 'Initial');
  assert.throws(() => first.update('company', id, revision, { name: 'Old' }), ProjectConflictError);
  assert.throws(() => first.archive('company', id, revision), ProjectConflictError);
  assert.deepEqual(first.get('company', id), updated);
});

test('appends durable decisions in project revision order and preserves them after archive', (t) => {
  const { databasePath, open, databases } = fixture(t);
  const projects = open();
  const { id, revision } = projects.create('company', { name: 'Project' });
  const source = { title: ' Runtime ', body: ' Choose SQLite. ' };
  const first = projects.addDecision('company', id, revision, source);
  assert.deepEqual(first.decision, {
    id: first.decision.id, projectId: id, revision: first.project.revision,
    title: 'Runtime', body: 'Choose SQLite.', createdAt: first.project.updatedAt,
  });
  assert.throws(() => projects.addDecision('company', id, revision, source), ProjectConflictError);
  const second = projects.addDecision('company', id, first.project.revision,
    { title: 'Storage', body: 'Use a local database file.' });
  const archived = projects.archive('company', id, second.project.revision);
  assert.equal(archived.revision, 4);
  assert.equal(archived.archivedAt, archived.updatedAt);
  assert.throws(() => projects.update('company', id, archived.revision, { name: 'Archived' }), ProjectConflictError);
  assert.throws(() => projects.addDecision('company', id, archived.revision, source), ProjectConflictError);
  assert.deepEqual(projects.list('company'), []);
  assert.deepEqual(projects.list('company', { includeArchived: true }), [archived]);
  assert.deepEqual(open().listDecisions('company', id), [second.decision, first.decision]);
  assert.deepEqual(projects.listDecisions('company', id, { limit: 1 }), [second.decision]);
  assert.deepEqual(projects.listDecisions('company', id, { beforeRevision: second.decision.revision }), [first.decision]);

  const db = new DatabaseSync(databasePath);
  databases.push(db);
  assert.throws(() => db.exec("UPDATE project_decisions SET title = 'Modified'"), /immutable/);
  assert.throws(() => db.exec('DELETE FROM project_decisions'), /immutable/);
});

test('validates fields and bounded scanning parameters', (t) => {
  const projects = fixture(t).open();
  assert.throws(() => projects.create('', { name: 'Project' }), TypeError);
  assert.throws(() => projects.create('company', { name: '' }), TypeError);
  assert.throws(() => projects.create('company', { name: 'X'.repeat(161) }), TypeError);
  const { id, revision } = projects.create('company', { name: 'Project' });
  assert.throws(() => projects.update('company', id, revision, {}), TypeError);
  assert.throws(() => projects.archive('company', id, '1'), TypeError);
  assert.throws(() => projects.addDecision('company', id, revision, { title: 'Test', body: ' ' }), TypeError);
  assert.throws(() => projects.list('company', { limit: 251 }), TypeError);
  assert.throws(() => projects.list('company', { includeArchived: 'true' }), TypeError);
  assert.throws(() => projects.listDecisions('company', id, { beforeRevision: 0 }), TypeError);
  assert.equal(projects.get('company', id).revision, revision);
});
