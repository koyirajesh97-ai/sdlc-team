import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EmployeeStore } from './employees.mjs';
import { RoleConflictError, RoleNotFoundError, RoleRegistry } from './roles.mjs';

const definition = {
  name: 'Release writer',
  department: 'Delivery',
  responsibilities: ['Write release notes'],
  seniority: 'Senior',
  skills: ['release-notes'],
  acceptanceCriteria: ['Release notes include verified changes'],
};

function database(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-roles-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return join(directory, 'registry.sqlite');
}

test('publishes draft versions and rolls back without modifying versioned history', (t) => {
  const path = database(t);
  const roles = new RoleRegistry(path, { clock: () => 1000 });
  try {
    let role = roles.createDraft('one', 'writer', 0, definition);
    assert.equal(role.id, 'writer');
    assert.equal(role.latestVersion, 1);
    assert.equal(role.revision, 1);
    assert.equal(role.activeDefinition, null);
    assert.equal(roles.isAssignable('one', 'writer', 1), false);
    role = roles.publish('one', 'writer', 1, 1);
    assert.equal(role.revision, 2);
    assert.equal(role.activeVersion, 1);
    assert.equal(role.activeDefinition.name, 'Release writer');
    assert.equal(roles.isAssignable('one', 'writer', 1), true);

    role = roles.createDraft('one', 'writer', 2, { ...definition, name: 'Release editor' });
    assert.equal(role.revision, 3);
    assert.equal(role.latestVersion, 2);
    assert.equal(role.latestDefinition.name, 'Release editor');
    assert.equal(role.activeDefinition.name, 'Release writer');
    assert.throws(() => roles.rollback('one', 'writer', 3, 2), RoleConflictError);
    role = roles.publish('one', 'writer', 3, 2);
    assert.equal(role.activeVersion, 2);
    assert.equal(roles.isAssignable('one', 'writer', 1), false);
    role = roles.rollback('one', 'writer', 4, 1);
    assert.equal(role.activeVersion, 1);
    assert.equal(role.latestVersion, 2);
    assert.equal(role.revision, 5);
  } finally {
    roles.close();
  }

  const reopened = new RoleRegistry(path);
  t.after(() => reopened.close());
  assert.deepEqual(reopened.history('one', 'writer').map(({ action, version }) => [action, version]), [
    ['rolled-back', 1], ['published', 2], ['drafted', 2], ['published', 1], ['drafted', 1],
  ]);
  assert.equal(reopened.getVersion('one', 'writer', 2).definition.name, 'Release editor');
  assert.equal(reopened.getVersion('one', 'writer', 2).published, true);
  assert.equal(reopened.get('one', 'writer').activeDefinition.name, 'Release writer');
});

test('rejects stale writers and keeps identical role IDs isolated between tenants', (t) => {
  const path = database(t);
  const first = new RoleRegistry(path);
  const second = new RoleRegistry(path);
  t.after(() => { first.close(); second.close(); });
  first.createDraft('one', 'writer', 0, definition);
  second.createDraft('two', 'writer', 0, { ...definition, name: 'Tenant two writer' });
  assert.throws(() => second.publish('three', 'writer', 1, 1), RoleNotFoundError);
  assert.equal(second.get('three', 'writer'), null);
  assert.deepEqual(second.history('three', 'writer'), []);
  assert.equal(second.getVersion('three', 'writer', 1), null);
  assert.equal(second.list('two')[0].latestDefinition.name, 'Tenant two writer');
  first.publish('one', 'writer', 1, 1);
  assert.throws(() => second.createDraft('one', 'writer', 1, definition), RoleConflictError);
  assert.throws(() => second.createDraft('one', 'writer', 0, definition), RoleConflictError);
  assert.equal(second.get('one', 'writer').revision, 2);
  assert.equal(second.isAssignable('two', 'writer', 1), false);
});

test('rejects permission fields and leaves tool requests as role metadata', (t) => {
  const roles = new RoleRegistry(database(t));
  t.after(() => roles.close());
  assert.throws(() => roles.createDraft('one', 'writer', 0, { ...definition, permissions: ['admin'] }), TypeError);
  assert.throws(() => roles.createDraft('one', 'writer', 0, { ...definition, responsibilities: [] }), TypeError);
  assert.deepEqual(roles.list('one'), []);
  const requestedTools = ['documentation-preview'];
  roles.createDraft('one', 'writer', 0, { ...definition, requestedTools });
  const role = roles.publish('one', 'writer', 1, 1);
  assert.deepEqual(role.activeDefinition.requestedTools, requestedTools);
  assert.equal(Object.hasOwn(role.activeDefinition, 'permissions'), false);
});

test('requires same-tenant published reporting roles and rejects reporting cycles', (t) => {
  const roles = new RoleRegistry(database(t));
  t.after(() => roles.close());
  roles.createDraft('one', 'manager', 0, { ...definition, reportsToRoleId: 'writer' });
  roles.createDraft('two', 'writer', 0, definition);
  roles.publish('two', 'writer', 1, 1);
  assert.throws(() => roles.publish('one', 'manager', 1, 1), RoleConflictError);
  roles.createDraft('one', 'writer', 0, definition);
  roles.publish('one', 'writer', 1, 1);
  roles.publish('one', 'manager', 1, 1);
  roles.createDraft('one', 'writer', 2, { ...definition, reportsToRoleId: 'manager' });
  assert.throws(() => roles.publish('one', 'writer', 3, 2), RoleConflictError);
  assert.equal(roles.get('one', 'writer').activeVersion, 1);
  assert.equal(roles.history('one', 'writer').length, 3);
});

test('employees can be hired against the active role, and existing assignments stay pinned', (t) => {
  const path = database(t);
  const roles = new RoleRegistry(path);
  const employees = new EmployeeStore(path, { validateRole: roles.isAssignable.bind(roles) });
  t.after(() => { employees.close(); roles.close(); });
  const candidate = { name: 'Riley', roleId: 'writer', roleVersion: 1, department: 'Delivery' };
  roles.createDraft('one', 'writer', 0, definition);
  assert.throws(() => employees.create('one', candidate), TypeError);
  roles.publish('one', 'writer', 1, 1);
  const employee = employees.create('one', candidate);
  roles.createDraft('one', 'writer', 2, { ...definition, name: 'Release editor' });
  roles.publish('one', 'writer', 3, 2);
  assert.throws(() => employees.create('one', candidate), TypeError);
  assert.equal(employees.get('one', employee.id).roleVersion, 1);
  assert.equal(employees.update('one', employee.id, 1, { name: 'Riley R.' }).roleVersion, 1);
});
