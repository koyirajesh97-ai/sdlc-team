const GITHUB_API = 'https://api.github.com';
const SHA = /^[a-f0-9]{40}$/;
const REPOSITORY_PART = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const WORKFLOW = /^\.github\/workflows\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.ya?ml$/;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

const positiveId = (id) => Number.isSafeInteger(id) && id > 0;
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const denied = (reason) => ({ passed: false, reason });

function validatePolicy(policy) {
  const { owner, repository, repositoryId, workflowId, workflowPath, workflowBlobSha, requiredJobs } = policy ?? {};
  if (!matches(REPOSITORY_PART, owner) || !matches(REPOSITORY_PART, repository) ||
      !positiveId(repositoryId) || !positiveId(workflowId) || !matches(WORKFLOW, workflowPath) ||
      !matches(SHA, workflowBlobSha) || !Array.isArray(requiredJobs) || requiredJobs.length === 0 ||
      requiredJobs.length > PAGE_SIZE || requiredJobs.some((name) => typeof name !== 'string' || !name.trim()) ||
      new Set(requiredJobs).size !== requiredJobs.length) {
    throw new TypeError('A trusted repository, pinned workflow and unique required CI jobs are required');
  }
}

async function readGitHub(url, token, fetchImpl) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`GitHub evidence request failed (HTTP ${response.status})`);
  return response.json();
}

function runMatches(run, policy, runId, revision) {
  const path = typeof run?.path === 'string' ? run.path.split('@', 1)[0] : '';
  const [owner, repository, ...relative] = path.split('/');
  const pathMatches = path === policy.workflowPath ||
    (owner.toLowerCase() === policy.owner.toLowerCase() && repository?.toLowerCase() === policy.repository.toLowerCase() &&
      relative.join('/') === policy.workflowPath);
  return run?.id === runId && run.head_sha === revision &&
    run.repository?.id === policy.repositoryId && run.head_repository?.id === policy.repositoryId &&
    run.workflow_id === policy.workflowId && pathMatches &&
    run.event === 'push' && positiveId(run.run_attempt);
}

async function readJobs(request, runPath, attempt) {
  const jobs = [];
  let total;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await request(`${runPath}/attempts/${attempt}/jobs?per_page=${PAGE_SIZE}&page=${page}`);
    if (!Number.isSafeInteger(data?.total_count) || data.total_count < 0 || data.total_count > PAGE_SIZE * MAX_PAGES ||
        !Array.isArray(data.jobs) || data.jobs.length > PAGE_SIZE) return null;
    total ??= data.total_count;
    if (total !== data.total_count) return null;
    jobs.push(...data.jobs);
    if (jobs.length === total) return jobs;
    if (jobs.length > total || data.jobs.length !== PAGE_SIZE) return null;
  }
  return null;
}

/**
 * Verify a GitHub Actions push run for one exact revision. Supply policy and an
 * optional actions/contents read token from trusted server configuration. The
 * caller may supply the revision and run ID, but never the workflow or job data.
 *
 * A denied or unavailable result must leave the quality gate closed. This gate
 * does not start jobs or grant approval to integrate, release or deploy.
 */
export async function verifyDeveloperEvidence({ revision, runId, policy, token, fetchImpl = fetch }) {
  validatePolicy(policy);
  if (!matches(SHA, revision) || !positiveId(runId)) {
    return denied('A full commit SHA and numeric workflow run ID are required');
  }

  const repoPath = `/repos/${policy.owner}/${policy.repository}`;
  const runPath = `${repoPath}/actions/runs/${runId}`;
  const request = (path) => readGitHub(`${GITHUB_API}${path}`, token, fetchImpl);
  const run = await request(runPath);
  if (!runMatches(run, policy, runId, revision)) return denied('Workflow run does not match the configured repository, workflow and revision');
  if (run.status !== 'completed' || run.conclusion !== 'success') return denied('Workflow run has not completed successfully');

  const file = await request(`${repoPath}/contents/${policy.workflowPath}?ref=${revision}`);
  if (file?.type !== 'file' || file.path !== policy.workflowPath || file.sha !== policy.workflowBlobSha) {
    return denied('Workflow contents differ from the approved definition');
  }

  const jobs = await readJobs(request, runPath, run.run_attempt);
  if (!jobs || new Set(jobs.map((job) => job?.id)).size !== jobs.length ||
      jobs.some((job) => !positiveId(job?.id) || job.run_id !== runId ||
        (job.run_attempt !== undefined && job.run_attempt !== run.run_attempt) || job.head_sha !== revision)) {
    return denied('Workflow job evidence is incomplete or inconsistent');
  }

  const required = [];
  for (const name of policy.requiredJobs) {
    const matchingJobs = jobs.filter((job) => job.name === name);
    const [job] = matchingJobs;
    const started = Date.parse(job?.started_at);
    const completed = Date.parse(job?.completed_at);
    if (matchingJobs.length !== 1 || job.status !== 'completed' || job.conclusion !== 'success' ||
        !Number.isFinite(started) || !Number.isFinite(completed) || completed < started) {
      return denied('A required job is missing, ambiguous or unsuccessful');
    }
    required.push({ id: job.id, name, startedAt: job.started_at, completedAt: job.completed_at,
      url: `https://github.com/${policy.owner}/${policy.repository}/actions/runs/${runId}/job/${job.id}` });
  }
  return {
    passed: true,
    revision,
    repositoryId: policy.repositoryId,
    workflowId: policy.workflowId,
    workflowBlobSha: policy.workflowBlobSha,
    runId,
    attempt: run.run_attempt,
    verifiedAt: new Date().toISOString(),
    jobs: required,
  };
}
