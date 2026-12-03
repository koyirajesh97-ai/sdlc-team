import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DeveloperHandoffs, HandoffConflictError, HandoffNotFoundError, HandoffVerificationError } from './handoffs.mjs';
import { ProjectRegistry } from './projects.mjs';
import { WorkItemRegistry } from './work-items.mjs';

const tenant = 'local-owner';
const input = { expectedRevision: 1, commitSha: 'a'.repeat(40), runId: 21 };
const policy = {
  owner: 'example', repository: 'project', repositoryId: 412, workflowId: 180,
  workflowPath: '.github/workflows/verify.yml', workflowBlobSha: 'b'.repeat(40), requiredJobs: ['build', 'test'],
};
const iso = '2026-12-03T20:15:00.000Z';
const result = (revision = input.commitSha, runId = input.runId) => ({
  passed: true, revision, runId, repositoryId: policy.repositoryId, workflowId: policy.workflowId,
  workflowBlobSha: policy.workflowBlobSha, attempt: 1, verifiedAt: iso,
  jobs: policy.requiredJobs.map((name, index) => ({ id: 100 + index, name, startedAt: iso, completedAt: iso })),
});

function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-handoffs-'));
  const path = join(directory, 'work.sqlite');
  const projects = new ProjectRegistry(path);
  const items = new WorkItemRegistry(path);
  const project = projects.create(tenant, { name: 'Test project' });
  const item = items.create(tenant, project.id, { kind: 'story', title: 'Find a book' });
  const calls = [];
  const handoffs = new DeveloperHandoffs(path, {
    policyForProject: (requestedTenant, projectId) => {
      assert.equal(requestedTenant, tenant);
      assert.equal(projectId, project.id);
      return { policy, token: 'synthetic-test-token' };
    },
    verify: async (request) => {
      calls.push(request);
      return result(request.revision, request.runId);
    },
    clock: () => 200,
    ...options,
  });
  t.after(() => {
    handoffs.close();
    items.close();
    projects.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { path, projects, items, project, item, handoffs, calls,
    create: (fields = input) => handoffs.create(tenant, project.id, item.id, fields),
    get: () => handoffs.get(tenant, project.id, item.id) };
}

test('persists a durable and idempotent receipt based on configured CI', async (t) => {
  const { path, project, item, calls, create } = fixture(t);
  const receipt = await create({ ...input, evidence: { passed: true }, policy: { workflowId: 1 } });
  assert.equal(receipt.status, 'ready');
  assert.equal(receipt.workItemRevision, 1);
  assert.equal(receipt.commitSha, input.commitSha);
  assert.equal(receipt.runId, input.runId);
  assert.equal(receipt.evidence.workflowId, policy.workflowId);
  assert.deepEqual(receipt.evidence.jobs.map(({ name }) => name), policy.requiredJobs);
  assert.equal(receipt.evidence.jobs[0].url, 'https://github.com/example/project/actions/runs/21/job/100');
  assert.ok(!JSON.stringify(receipt).includes('synthetic-test-token'));
  assert.equal(calls[0].policy.workflowId, policy.workflowId);
  assert.equal(calls[0].token, 'synthetic-test-token');
  assert.deepEqual(await create(), receipt);
  await assert.rejects(create({ ...input, runId: 39 }), HandoffConflictError);
  assert.equal(calls.length, 1);

  const reopened = new DeveloperHandoffs(path);
  try {
    assert.deepEqual(reopened.get(tenant, project.id, item.id), receipt);
  } finally {
    reopened.close();
  }
});

test('marks a receipt stale after a work item edit and records a fresh revision independently', async (t) => {
  const { items, project, item, create, get } = fixture(t);
  await create();
  items.update(tenant, project.id, item.id, 1, { title: 'Find a library book' });
  assert.equal(get().status, 'stale');
  await assert.rejects(create(), HandoffConflictError);
  const newer = await create({ ...input, expectedRevision: 2, commitSha: 'c'.repeat(40), runId: 51 });
  assert.equal(newer.status, 'ready');
  assert.equal(newer.workItemRevision, 2);
  assert.equal(get().commitSha, 'c'.repeat(40));
});

test('refuses a change while remote CI is being verified', async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const verified = Promise.withResolvers();
  const { items, project, item, create, get } = fixture(t, {
    verify: async () => { verified.resolve(); return promise; },
  });
  const pending = create();
  await verified.promise;
  items.update(tenant, project.id, item.id, 1, { title: 'Find exact books' });
  resolve(result());
  await assert.rejects(pending, HandoffConflictError);
  assert.equal(get(), null);
});

test('isolates projects and tenants and marks archived receipts stale', async (t) => {
  const { projects, project, item, handoffs, calls, create, get } = fixture(t);
  const other = projects.create(tenant, { name: 'Other' });
  await assert.rejects(handoffs.create(tenant, other.id, item.id, input), HandoffNotFoundError);
  await assert.rejects(handoffs.create('another-tenant', project.id, item.id, input), HandoffNotFoundError);
  assert.equal(calls.length, 0);
  await create();
  assert.equal(handoffs.get('another-tenant', project.id, item.id), null);
  assert.equal(handoffs.get(tenant, other.id, item.id), null);
  projects.archive(tenant, project.id, 1);
  assert.equal(get().status, 'stale');
  await assert.rejects(create(), HandoffConflictError);
  assert.equal(calls.length, 1);
});

test('ignores failed, mismatched or unavailable CI evidence', async (t) => {
  let evidence;
  const { create, get } = fixture(t, {
    verify: async () => {
      if (evidence instanceof Error) throw evidence;
      return evidence;
    },
  });
  for (const invalid of [
    { passed: false, reason: 'synthetic raw upstream error' },
    result('c'.repeat(40)),
    result(input.commitSha, 999),
    { ...result(), jobs: [] },
    { ...result(), workflowId: 42 },
    new Error('synthetic raw upstream error'),
  ]) {
    evidence = invalid;
    await assert.rejects(create(), (error) => error instanceof HandoffVerificationError &&
      !error.message.includes('synthetic raw upstream error'));
    assert.equal(get(), null);
  }
});

test('concurrent successful submissions preserve one receipt for an item revision', async (t) => {
  const checks = [];
  const { create, get } = fixture(t, {
    verify: async () => {
      const check = Promise.withResolvers();
      checks.push(check);
      return check.promise;
    },
  });
  const first = create();
  const second = create({ ...input, runId: 99 });
  await Promise.resolve();
  assert.equal(checks.length, 2);
  checks[0].resolve(result());
  assert.equal((await first).runId, input.runId);
  checks[1].resolve(result(input.commitSha, 99));
  await assert.rejects(second, HandoffConflictError);
  assert.equal(get().runId, input.runId);
});
