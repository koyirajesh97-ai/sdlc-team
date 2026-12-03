import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EmployeeConflictError, EmployeeNotFoundError, EmployeeStore } from './employees.mjs';

const details = {
  name: 'Taylor', roleId: 'designer', roleVersion: 1, department: 'Product',
  seniority: 'Senior', avatar: 'teal', model: 'test-model', skills: ['ux'], projectIds: ['recipes'],
};
const validateRole = (tenant, roleId, version) => roleId === 'designer'
  && (version === 1 || (tenant === 'company-a' && version === 2));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-employees-'));
  const db = join(dir, 'test.sqlite');
  let now = 100;
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    store(validator = validateRole) {
      const store = new EmployeeStore(db, { validateRole: validator, clock: () => ++now });
      stores.push(store);
      return store;
    },
  };
}

test('persists profile records and rejects stale updates from other connections', t => {
  const setup = fixture(t);
  const first = setup.store();
  const hired = first.create('company-a', { ...details, status: 'probation' });
  assert.equal(hired.version, 1);
  assert.equal(hired.status, 'probation');

  const second = setup.store();
  assert.deepEqual(second.get('company-a', hired.id), hired);
  const promoted = second.update('company-a', hired.id, hired.version, {
    status: 'active', roleVersion: 2, name: 'Taylor I.',
  });
  assert.equal(promoted.version, 2);
  assert.equal(promoted.roleVersion, 2);
  assert.equal(promoted.createdAt, hired.createdAt);
  assert.ok(promoted.updatedAt > hired.updatedAt);
  assert.throws(() => first.update('company-a', hired.id, hired.version, { name: 'Stale' }), EmployeeConflictError);
  assert.deepEqual(first.list('company-a'), [promoted]);
  assert.deepEqual(first.history('company-a', hired.id), [
    { event: 'updated', employee: promoted },
    { event: 'hired', employee: hired },
  ]);
});

test('scopes employee reads and reporting relationships to their tenant', t => {
  const store = fixture(t).store();
  const manager = store.create('company-a', details);
  assert.equal(store.get('company-b', manager.id), null);
  assert.deepEqual(store.history('company-b', manager.id), []);
  assert.deepEqual(store.list('company-b'), []);
  assert.throws(() => store.update('company-b', manager.id, 1, { status: 'leave' }), EmployeeNotFoundError);
  assert.throws(() => store.offboard('company-b', manager.id, 1), EmployeeNotFoundError);
  assert.throws(() => store.create('company-b', { ...details, managerId: manager.id }),
    { message: 'Select an available manager in the same tenant.' });
  assert.throws(() => store.create('company-b', { ...details, roleVersion: 2 }),
    { message: 'Select an approved, published role version.' });
});

test('requires approved roles for hires and reassignments and retains previously pinned versions', t => {
  let published = true;
  const store = fixture(t).store(() => published);
  const employee = store.create('company-a', details);
  published = false;
  assert.throws(() => store.create('company-a', details), { message: 'Select an approved, published role version.' });
  assert.throws(() => store.update('company-a', employee.id, 1, { roleVersion: 2 }),
    { message: 'Select an approved, published role version.' });
  assert.throws(() => store.update('company-a', employee.id, 1, { permissions: ['all'] }), TypeError);
  assert.equal(store.update('company-a', employee.id, 1, { status: 'leave' }).roleVersion, 1);
});

test('rejects reporting cycles and retains employee and report history after offboarding', t => {
  const store = fixture(t).store();
  const lead = store.create('company-a', details);
  const report = store.create('company-a', { ...details, managerId: lead.id });
  const indirect = store.create('company-a', { ...details, managerId: report.id });
  for (const managerId of [lead.id, report.id, indirect.id]) {
    assert.throws(() => store.update('company-a', lead.id, 1, { managerId }), EmployeeConflictError);
  }

  const offboarded = store.offboard('company-a', lead.id, 1);
  assert.equal(offboarded.status, 'offboarded');
  assert.deepEqual(offboarded.projectIds, []);
  assert.deepEqual(store.offboard('company-a', lead.id, 2), offboarded);
  assert.deepEqual(store.history('company-a', lead.id).map(entry => entry.employee.projectIds), [[], ['recipes']]);
  assert.throws(() => store.update('company-a', lead.id, 2, { status: 'active' }), EmployeeConflictError);
  assert.throws(() => store.create('company-a', { ...details, managerId: lead.id }),
    { message: 'Select an available manager in the same tenant.' });
  assert.equal(store.get('company-a', report.id).managerId, null);
  assert.equal(store.get('company-a', indirect.id).managerId, report.id);
  assert.deepEqual(store.history('company-a', report.id).map(entry => entry.event), ['manager-offboarded', 'hired']);
  assert.throws(() => store.update('company-a', report.id, 1, { status: 'leave' }), EmployeeConflictError);
});
