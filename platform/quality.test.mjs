import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyDeveloperEvidence } from './quality.mjs';

const revision = 'a'.repeat(40);
const runId = 712;
const policy = {
  owner: 'example',
  repository: 'project',
  repositoryId: 111,
  workflowId: 23,
  workflowPath: '.github/workflows/verify.yml',
  workflowBlobSha: 'b'.repeat(40),
  requiredJobs: ['Build', 'Unit tests'],
};
const run = {
  id: runId,
  head_sha: revision,
  repository: { id: policy.repositoryId },
  head_repository: { id: policy.repositoryId },
  workflow_id: policy.workflowId,
  path: policy.workflowPath,
  event: 'push',
  run_attempt: 3,
  status: 'completed',
  conclusion: 'success',
};
const file = { path: policy.workflowPath, type: 'file', sha: policy.workflowBlobSha };
const job = (id, name) => ({
  id, name, run_id: runId, run_attempt: run.run_attempt, head_sha: revision,
  status: 'completed', conclusion: 'success',
  started_at: '2026-12-03T12:00:00Z',
  completed_at: '2026-12-03T12:01:00Z',
});
const jobs = [job(7, 'Build'), job(8, 'Unit tests')];
const runPath = '/repos/example/project/actions/runs/712';

function fixture({
  runData = run,
  workflow = file,
  pages = [{ total_count: jobs.length, jobs }],
} = {}) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (requestUrl, options) => {
      const url = new URL(requestUrl);
      assert.equal(url.origin, 'https://api.github.com');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer example-read-token');
      assert.ok(options.signal instanceof AbortSignal);
      calls.push(url.pathname + url.search);
      if (url.pathname === runPath) return Response.json(runData);
      if (url.pathname.endsWith('/contents/' + policy.workflowPath)) {
        assert.equal(url.searchParams.get('ref'), revision);
        return Response.json(workflow);
      }
      assert.equal(url.pathname, runPath + '/attempts/3/jobs');
      assert.equal(url.searchParams.get('per_page'), '100');
      return Response.json(pages[Number(url.searchParams.get('page')) - 1]);
    },
  };
}
const check = (fetchImpl, overrides = {}) => verifyDeveloperEvidence({
  revision, runId, policy, token: 'example-read-token', fetchImpl, ...overrides,
});

test('records passing named jobs from the pinned revision and workflow attempt', async () => {
  const { calls, fetchImpl } = fixture();
  const evidence = await check(fetchImpl);
  assert.equal(evidence.passed, true);
  assert.equal(evidence.revision, revision);
  assert.equal(evidence.workflowBlobSha, policy.workflowBlobSha);
  assert.equal(evidence.runId, runId);
  assert.equal(evidence.attempt, 3);
  assert.deepEqual(evidence.jobs.map(({ id, name }) => ({ id, name })), [
    { id: 7, name: 'Build' },
    { id: 8, name: 'Unit tests' },
  ]);
  assert.equal(evidence.jobs[0].url, 'https://github.com/example/project/actions/runs/712/job/7');
  assert.equal(calls.length, 3);
  assert.ok(!JSON.stringify(evidence).includes('example-read-token'));
});

test('refuses another revision, workflow, repo, event, and unfinished run', async () => {
  const mutations = [
    { head_sha: 'c'.repeat(40) },
    { workflow_id: 42 },
    { path: '.github/workflows/alternate.yml' },
    { repository: { id: 999 } },
    { head_repository: { id: 999 } },
    { event: 'pull_request' },
    { status: 'in_progress', conclusion: null },
  ];
  for (const mutation of mutations) {
    const { calls, fetchImpl } = fixture({ runData: { ...run, ...mutation } });
    assert.equal((await check(fetchImpl)).passed, false);
    assert.deepEqual(calls, [runPath]);
  }
});

test('refuses a changed workflow definition before fetching jobs', async () => {
  const { calls, fetchImpl } = fixture({ workflow: { ...file, sha: 'c'.repeat(40) } });
  assert.deepEqual(await check(fetchImpl), { passed: false, reason: 'Workflow contents differ from the approved definition' });
  assert.equal(calls.length, 2);
});

test('fails closed when required jobs are skipped, duplicated or belong to another run', async () => {
  const alternatives = [
    [jobs[0]],
    [...jobs, job(9, 'Unit tests')],
    [jobs[0], { ...jobs[1], conclusion: 'skipped' }],
    [jobs[0], { ...jobs[1], run_attempt: 2 }],
    [jobs[0], { ...jobs[1], run_id: 999 }],
    [jobs[0], { ...jobs[1], head_sha: 'c'.repeat(40) }],
    [jobs[0], { ...jobs[1], completed_at: null }],
  ];
  for (const candidates of alternatives) {
    const { fetchImpl } = fixture({ pages: [{ total_count: candidates.length, jobs: candidates }] });
    assert.equal((await check(fetchImpl)).passed, false);
  }
});

test('requires consistent pages and detects an ambiguous job on the second page', async () => {
  const firstPage = [...jobs, ...Array.from({ length: 98 }, (_, index) => job(100 + index, 'Optional ' + index))];
  const pages = [
    { total_count: 101, jobs: firstPage },
    { total_count: 101, jobs: [job(200, 'Extra')] },
  ];
  const { calls, fetchImpl } = fixture({ pages });
  assert.equal((await check(fetchImpl)).passed, true);
  assert.match(calls.at(-1), /[?&]page=2$/);
  pages[1].jobs[0].name = 'Build';
  assert.equal((await check(fetchImpl)).passed, false);
  pages[1].total_count = 100;
  assert.equal((await check(fetchImpl)).passed, false);
});

test('validates input before requests and surfaces unavailable evidence', async () => {
  const { calls, fetchImpl } = fixture();
  assert.equal((await check(fetchImpl, { revision: revision.slice(0, 7) })).passed, false);
  assert.equal((await check(fetchImpl, { runId: '712' })).passed, false);
  await assert.rejects(check(fetchImpl, { policy: { ...policy, requiredJobs: [] } }), TypeError);
  assert.deepEqual(calls, []);
  await assert.rejects(check(async () => new Response(null, { status: 403 })), /HTTP 403/);
});
