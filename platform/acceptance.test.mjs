import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { AcceptanceConflictError, AcceptanceNotFoundError, AcceptanceRegistry } from './acceptance.mjs';
import { DeveloperHandoffs } from './handoffs.mjs';
import { ProjectRegistry } from './projects.mjs';
import { WorkItemRegistry } from './work-items.mjs';

const tenant = 'owner';
const commitSha = 'a'.repeat(40);
const iso = '2026-12-03T20:15:00.000Z';
const expectedRevision = 1;
const criteria = ['A known title appears.', 'The title can be saved.'];
const passing = criteria.map((_, criterionIndex) => ({ criterionIndex, outcome: 'passed' }));
const input = { expectedRevision, commitSha };
const uat = { ...input, outcome: 'passed', notes: 'Owner completed the library checkout journey.' };

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-acceptance-'));
  const path = join(directory, 'work.sqlite');
  const projects = new ProjectRegistry(path);
  const work = new WorkItemRegistry(path);
  const project = projects.create(tenant, { name: 'Library' });
  const item = work.create(tenant, project.id, { kind: 'story', title: 'Find a book', acceptanceCriteria: criteria });
  const policy = {
    owner: 'example', repository: 'library', repositoryId: 20, workflowId: 21,
    workflowBlobSha: 'b'.repeat(40), requiredJobs: ['test'],
  };
  const handoffs = new DeveloperHandoffs(path, {
    policyForProject: () => ({ policy }),
    verify: async ({ revision, runId }) => ({
      passed: true, revision, runId, repositoryId: policy.repositoryId, workflowId: policy.workflowId,
      workflowBlobSha: policy.workflowBlobSha, attempt: 1, verifiedAt: iso,
      jobs: [{ id: 20, name: 'test', startedAt: iso, completedAt: iso }],
    }),
  });
  const records = new AcceptanceRegistry(path, { clock: () => 705 });
  t.after(() => {
    records.close();
    handoffs.close();
    work.close();
    projects.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    records, projects, work, project, item, path,
    create: (stage, data) => records.create(tenant, project.id, item.id, stage, data),
    get: (stage, options) => records.get(tenant, project.id, item.id, stage, options),
    handoff: (fields = input) => handoffs.create(tenant, project.id, item.id, { ...fields, runId: fields.expectedRevision }),
  };
}

test('records owner-attested manual QA and UAT for one verified commit', async (t) => {
  const { handoff, create, get, project, item, path } = fixture(t);
  assert.throws(() => create('qa', { ...input, criteriaResults: passing }), /verified developer handoff/);
  await handoff();
  assert.throws(() => create('uat', uat), /Passing manual QA/);
  const manualQA = create('qa', { ...input, criteriaResults: [...passing].reverse() });
  assert.deepEqual(manualQA, {
    projectId: project.id, workItemId: item.id, workItemRevision: 1, commitSha, runId: 1,
    stage: 'qa', outcome: 'passed', notes: '', createdAt: 705, status: 'current', attestation: 'owner_manual',
    criteriaResults: passing.map((entry) => ({ ...entry, criterion: criteria[entry.criterionIndex], notes: '' })),
  });
  assert.deepEqual(create('qa', { ...input, criteriaResults: passing }), manualQA);
  const manualUAT = create('uat', uat);
  assert.equal(manualUAT.attestation, 'owner_manual');
  assert.equal(manualUAT.notes, uat.notes);
  assert.equal(get('uat').status, 'current');
  const reopened = new AcceptanceRegistry(path);
  try {
    assert.deepEqual(reopened.get(tenant, project.id, item.id, 'uat'), manualUAT);
  } finally {
    reopened.close();
  }
});

test('QA requires exact criterion coverage and a recorded failure blocks UAT', async (t) => {
  const { handoff, create, path } = fixture(t);
  await handoff();
  assert.throws(() => create('qa', { ...input, criteriaResults: [passing[0]] }), /every acceptance criterion/);
  assert.throws(() => create('qa', { ...input, criteriaResults: [passing[0], passing[0]] }), /one outcome per/);
  const failed = [passing[0], { ...passing[1], outcome: 'failed', notes: 'Save feedback was absent.' }];
  assert.throws(() => create('qa', { ...input, outcome: 'passed', criteriaResults: failed }), /disagrees/);
  const result = create('qa', { ...input, criteriaResults: failed });
  assert.equal(result.outcome, 'failed');
  assert.throws(() => create('uat', uat), /Passing manual QA/);
  assert.throws(() => create('qa', { ...input, criteriaResults: passing }), /already exists/);

  const db = new DatabaseSync(path);
  try {
    assert.throws(() => db.exec("UPDATE manual_acceptance_results SET outcome = 'passed'"), /immutable/);
    assert.throws(() => db.exec('DELETE FROM manual_acceptance_results'), /immutable/);
  } finally {
    db.close();
  }
});

test('stale, archived, mismatched commit and cross-tenant evidence are rejected', async (t) => {
  const { records, handoff, create, get, projects, project, work, item } = fixture(t);
  await handoff();
  assert.throws(() => create('qa', { ...input, commitSha: 'b'.repeat(40), criteriaResults: passing }), /verified developer handoff/);
  const qa = create('qa', { ...input, criteriaResults: passing });
  assert.equal(records.get('other', project.id, item.id, 'qa'), null);
  assert.throws(() => records.create('other', project.id, item.id, 'qa', { ...input, criteriaResults: passing }),
    AcceptanceNotFoundError);
  const changed = work.update(tenant, project.id, item.id, item.revision, { title: 'Find and save a book' });
  assert.deepEqual(get('qa'), { ...qa, status: 'stale' });
  assert.throws(() => create('uat', uat), /revision changed/);
  const current = { expectedRevision: changed.revision, commitSha: 'c'.repeat(40) };
  await handoff(current);
  assert.throws(() => create('uat', { ...uat, ...current }), /Passing manual QA/);
  assert.equal(create('qa', { ...current, criteriaResults: passing }).status, 'current');
  assert.equal(get('qa', { workItemRevision: 1 }).status, 'stale');
  projects.archive(tenant, project.id, project.revision);
  assert.equal(get('qa').status, 'stale');
  assert.throws(() => create('uat', { ...uat, ...current }), AcceptanceConflictError);
});
