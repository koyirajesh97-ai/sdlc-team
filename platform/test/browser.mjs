import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { IntakeBudget } from '../budget.mjs';
import { IncidentStore } from '../incidents.mjs';
import { EmployeeStore } from '../employees.mjs';
import { WorkItemRegistry } from '../work-items.mjs';
import { ProjectChat } from '../project-chat.mjs';
import { ProjectActivity } from '../project-activity.mjs';
import { AcceptanceRegistry } from '../acceptance.mjs';
import { DeveloperHandoffs } from '../handoffs.mjs';
import { PlanningRegistry } from '../planning.mjs';
import { SkillRegistry } from '../skills-registry.mjs';
import { ProjectRegistry } from '../projects.mjs';
import { RoleRegistry } from '../roles.mjs';
import { readImplementationBacklog } from '../backlog.mjs';
import { createIntakeServer } from '../server.mjs';
import { TaskStore } from '../store.mjs';
import { createOpenAIPlanner } from '../provider.mjs';
import { LOCAL_TENANT, startIntakeWorker } from '../intake.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { tasks } = await readImplementationBacklog();
const token = 'test-owner-token-with-more-than-32-characters';
const directory = await mkdtemp(join(tmpdir(), 'sdlc-browser-'));
const database = join(directory, 'platform.sqlite');
const store = new TaskStore(database);
const budget = new IntakeBudget(database);
budget.configure(LOCAL_TENANT, 1000, 1000);
const incidents = new IncidentStore(database);
const projects = new ProjectRegistry(database);
const items = new WorkItemRegistry(database);
const planning = new PlanningRegistry(database);
const chat = new ProjectChat(database, { workItems: items });
const activity = new ProjectActivity(database);
const skills = new SkillRegistry(database);
const qualityProject = projects.create(LOCAL_TENANT, { name: 'Verified delivery' });
items.create(LOCAL_TENANT, qualityProject.id, {
  kind: 'story', title: 'Prove the delivery candidate', acceptanceCriteria: ['Help text is visible'],
});
const policy = { owner: 'example-owner', repository: 'example-repo', repositoryId: 10,
  workflowId: 20, workflowBlobSha: 'b'.repeat(40), requiredJobs: ['test'] };
const proofSha = 'a'.repeat(40);
const handoffs = new DeveloperHandoffs(database, {
  policyForProject: () => ({ policy }),
  verify: async ({ revision, runId }) => ({
    passed: revision === proofSha, revision, runId, repositoryId: 10, workflowId: 20,
    workflowBlobSha: policy.workflowBlobSha, attempt: 1, verifiedAt: '2026-12-03T15:00:02Z',
    jobs: [{ id: 100, name: 'test', startedAt: '2026-12-03T15:00:00Z', completedAt: '2026-12-03T15:00:01Z' }],
  }),
});
const acceptance = new AcceptanceRegistry(database);
const roles = new RoleRegistry(database);
const employees = new EmployeeStore(database, { validateRole: roles.isAssignable.bind(roles) });
const server = createIntakeServer({ store, budget, incidents, projects, roles, employees, items, planning, chat, activity, skills, handoffs, acceptance,
  handoffProjectId: qualityProject.id, ownerToken: token });
const plan = {
  vision: 'Improve library search',
  requirements: ['Search books by title'],
  backlog: [{ title: 'Find a book', description: 'Offer title search', acceptanceCriteria: ['Matching titles are shown'] }],
  openQuestions: [],
};
const planner = createOpenAIPlanner({ apiKey: 'synthetic-key', fetchImpl: async () => Response.json({
  status: 'completed',
  usage: { input_tokens: 36, output_tokens: 120 },
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(plan) }] }],
}) });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
let stop;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  assert.equal((await fetch(url + '/api/implementation-backlog')).status, 401);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url);
  await page.getByLabel('Owner token').fill(token);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText('No ideas submitted.').waitFor();
  await page.getByText('Implementation backlog', { exact: true }).click();
  await page.getByText(`Showing ${tasks.length} of ${tasks.length} tasks.`).waitFor();
  await page.getByLabel('Search tasks').fill('SDLC-160');
  await page.getByText(`Showing 1 of ${tasks.length} tasks.`).waitFor();
  await page.getByText('SDLC-160', { exact: false }).click();
  await page.getByLabel('Search tasks').fill('does-not-match-a-task');
  await page.getByText('No tasks match these filters.').waitFor();
  await page.getByLabel('Search tasks').fill('');
  const todoCount = tasks.filter(({ status }) => status === 'TODO').length;
  if (todoCount) await page.locator('#implementation-state').selectOption('TODO');
  const expectedFilter = todoCount === 0 ? 'No tasks match these filters.' : `Showing ${todoCount} of ${tasks.length} tasks.`;
  assert.equal(await page.locator('#implementation-match-count').textContent(), expectedFilter);
  await page.getByLabel('Describe what to build and who will use it').fill('A test idea to cancel');
  await page.getByRole('button', { name: 'Generate product plan' }).click();
  await page.getByRole('button', { name: 'Pause intake' }).click();
  await page.getByText('Intake paused.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Resume intake' }).click();
  await page.getByText('Intake returned to the queue.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cancel intake' }).click();
  await page.getByText('Intake cancelled.', { exact: true }).waitFor();

  stop = startIntakeWorker(store, planner, { budget, pollMs: 50 });
  await page.getByLabel('Describe what to build and who will use it').fill('A searchable library catalog');
  await page.getByText('Add a reference', { exact: true }).click();
  await page.getByLabel('Reference title').fill('Library documentation');
  await page.getByLabel('Public HTTPS reference URL').fill('https://www.loc.gov/');

  await page.getByRole('button', { name: 'Generate product plan' }).click();
  await page.getByText(plan.vision, { exact: true }).waitFor();
  await page.getByText(plan.backlog[0].title, { exact: true }).waitFor();
  await page.getByText('Library documentation · https://www.loc.gov/', { exact: true }).waitFor();
  await page.getByText('Attempt history', { exact: true }).click();
  await page.getByText('Attempt 1 · succeeded · Checkpoint saved', { exact: true }).waitFor();

  await page.getByLabel('Describe what to build and who will use it').fill('A library events calendar');
  await page.getByRole('button', { name: 'Generate product plan' }).click();
  await page.getByText('The configured intake spending allowance is exhausted.', { exact: true }).first().waitFor();
  await page.getByText('Intake operations (1 open)', { exact: true }).click();
  await page.getByText('1 incident awaiting acknowledgement.', { exact: true }).waitFor();
  await page.getByText(/Provider-reported tokens: 36 input, 120 output/).waitFor();
  await page.getByRole('button', { name: 'Acknowledge', exact: true }).click();
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await page.getByText(/^resolved · Intake/).waitFor();

  await page.getByText('Organization', { exact: true }).click();
  await page.getByText('No roles created.', { exact: true }).waitFor();
  await page.getByLabel('Project name').fill('Library platform');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByText('Project created.', { exact: true }).waitFor();
  await page.getByRole('button', { name: /A searchable library catalog/ }).click();
  await page.getByText('Add plan backlog to project', { exact: true }).click();
  await page.getByLabel('Destination project').selectOption({ label: 'Library platform' });
  const importStories = page.getByRole('button', { name: 'Import stories' });
  await importStories.click();
  await page.getByText('1 imported story is in the project backlog.', { exact: true }).waitFor();
  const repeatImport = page.waitForResponse((response) => response.url().endsWith('/work-items/import-intake'));
  await importStories.click();
  assert.equal((await repeatImport).status(), 200);
  await page.getByLabel('Decision title').fill('Prefer a local database');
  await page.getByLabel('Decision', { exact: true }).fill('The library runs on one machine.');
  await page.getByRole('button', { name: 'Record decision' }).click();
  await page.getByText('Decision recorded.', { exact: true }).waitFor();
  await page.getByText('Prefer a local database', { exact: true }).waitFor();
  await page.getByText('Project work items', { exact: true }).click();
  await page.locator('#project-work-items').getByText('Find a book', { exact: true }).waitFor();
  assert.equal(await page.locator('#project-work-items').getByText('Find a book', { exact: true }).count(), 1);
  await page.getByLabel('Work item title').fill('Plan the library import');
  await page.getByLabel('Kind', { exact: true }).selectOption('story');
  await page.getByLabel('Acceptance criteria, one per line').fill('A sample row can be previewed');
  await page.getByRole('button', { name: 'Create work item' }).click();
  await page.getByText('Work item created.', { exact: true }).waitFor();
  await page.getByText('A sample row can be previewed', { exact: true }).waitFor();
  const item = page.locator('#project-work-items > li').filter({ has: page.locator('strong').filter({ hasText: /^Plan the library import$/ }) });
  const prerequisite = page.locator('#project-work-items > li').filter({ has: page.locator('strong').filter({ hasText: /^Find a book$/ }) });
  await item.getByText('Prerequisites', { exact: true }).click();
  await item.getByLabel('Prerequisite for Plan the library import').selectOption({ label: 'Find a book' });
  await item.getByRole('button', { name: 'Add prerequisite' }).click();
  await page.getByText('Prerequisites updated.', { exact: true }).waitFor();
  await page.getByLabel('State for Plan the library import').selectOption('in_progress');
  await item.getByRole('button', { name: 'Save state' }).click();
  await page.getByText('Complete all prerequisites before starting or completing this work.', { exact: true }).waitFor();
  await page.getByLabel('State for Find a book').selectOption('in_progress');
  await prerequisite.getByRole('button', { name: 'Save state' }).click();
  await prerequisite.getByText(/normal priority · in progress/).waitFor();
  await page.getByLabel('State for Find a book').selectOption('done');
  await prerequisite.getByRole('button', { name: 'Save state' }).click();
  await prerequisite.getByText(/normal priority · done/).waitFor();
  await page.getByLabel('State for Plan the library import').selectOption('in_progress');
  await item.getByRole('button', { name: 'Save state' }).click();
  await item.getByText(/normal priority · in progress/).waitFor();


  const planningPanel = page.locator('#project-planning');
  await planningPanel.locator(':scope > summary').click();
  await planningPanel.getByLabel('Sprint name').fill('Search sprint');
  await planningPanel.getByLabel('Start date').fill('2026-12-03');
  await planningPanel.getByLabel('End date').fill('2026-12-17');
  await planningPanel.getByRole('button', { name: 'Create sprint' }).click();
  await planningPanel.getByText('Edit sprint work', { exact: true }).click();
  await planningPanel.getByRole('checkbox', { name: 'Plan the library import' }).check();
  await planningPanel.getByRole('button', { name: 'Save sprint work' }).click();
  await planningPanel.getByText('Sprint work updated.', { exact: true }).waitFor();
  await planningPanel.getByLabel('Status for Search sprint').selectOption('active');
  await planningPanel.getByRole('button', { name: 'Save status', exact: true }).click();
  await planningPanel.getByText('Active · 2026-12-03 to 2026-12-17 · 1 work item', { exact: true }).waitFor();
  await planningPanel.getByLabel('Milestone title').fill('Search release');
  await planningPanel.getByLabel('Target date').fill('2026-12-20');
  await planningPanel.getByRole('button', { name: 'Create milestone' }).click();
  const milestoneStatus = planningPanel.getByLabel('Status for Search release');
  await milestoneStatus.selectOption('reached');
  await milestoneStatus.locator('../..').getByRole('button', { name: 'Save status', exact: true }).click();
  await planningPanel.getByText('Reached · 2026-12-20', { exact: true }).waitFor();

  await page.getByLabel('Role ID').fill('catalog-reviewer');
  await page.getByLabel('Role name').fill('Catalog Reviewer');
  await page.getByLabel('Department').fill('Library');
  await page.getByLabel('Responsibilities, one per line').fill('Review catalog updates');
  await page.getByRole('button', { name: 'Save role draft' }).click();
  await page.getByText('Role draft saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Publish latest' }).click();
  await page.getByText('Role published.', { exact: true }).waitFor();
  await page.getByLabel('Employee name').fill('Morgan Ellis');
  await page.getByLabel('Published role').selectOption('catalog-reviewer');
  await page.getByLabel('Initial project (optional)').selectOption({ label: 'Library platform' });
  await page.getByRole('button', { name: 'Hire employee' }).click();
  await page.getByText('Employee hired.', { exact: true }).waitFor();
  await page.locator('#employees').getByText('Morgan Ellis', { exact: true }).waitFor();
  const conversations = page.locator('#project-chat');
  await conversations.locator(':scope > summary').click();
  await conversations.getByLabel('Conversation title').fill('Catalog follow-ups');
  await conversations.getByRole('button', { name: 'Start conversation' }).click();
  await conversations.getByLabel('Owner message').fill('Review duplicate catalog entries');
  await conversations.getByRole('button', { name: 'Post message' }).click();
  await conversations.getByLabel('Assignee for message 1').selectOption({ label: 'Morgan Ellis' });
  await conversations.getByRole('button', { name: 'Create and assign task' }).click();
  await conversations.getByText(/Assigned to Morgan Ellis · Work item/).waitFor();
  const activityPanel = page.locator('#project-activity');
  await activityPanel.locator(':scope > summary').click();
  await activityPanel.getByText(/^decision recorded · Revision/).waitFor();
  assert.equal(await activityPanel.getByText(/Review duplicate catalog entries/).count(), 0);

  const assignee = page.getByRole('combobox', { name: 'Assignee for Plan the library import' });
  await assignee.selectOption({ label: 'Morgan Ellis' });
  await item.getByRole('button', { name: 'Save assignee' }).click();
  await item.getByText(/Assigned to Morgan Ellis/).waitFor();
  const member = page.locator('#employees > li').filter({ hasText: 'Morgan Ellis' });
  const membership = member.getByRole('combobox', { name: 'Project membership for Morgan Ellis' });
  await membership.selectOption({ label: 'Library platform (member)' });
  await member.getByRole('button', { name: 'Remove from project' }).click();
  await assignee.locator('option:disabled').filter({ hasText: 'Morgan Ellis (unavailable)' }).waitFor({ state: 'attached' });
  await membership.selectOption({ label: 'Library platform' });
  await member.getByRole('button', { name: 'Add to project' }).click();
  await assignee.locator('option:not(:disabled)').filter({ hasText: 'Morgan Ellis' }).waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Offboard', exact: true }).click();
  await page.getByText('Employee offboarded.', { exact: true }).waitFor();
  await assignee.locator('option:disabled').filter({ hasText: 'Morgan Ellis (unavailable)' }).waitFor({ state: 'attached' });
  await assignee.selectOption('');
  await item.getByRole('button', { name: 'Save assignee' }).click();
  await item.locator('p').filter({ hasText: 'Unassigned' }).waitFor();

  await page.getByRole('button', { name: 'Edit draft' }).click();
  await page.getByLabel('Role name').fill('Senior Catalog Reviewer');
  await page.getByRole('button', { name: 'Save role draft' }).click();
  await page.getByText('Role draft saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Publish latest' }).click();
  await page.getByText('Role published.', { exact: true }).waitFor();
  await page.getByText('Publication history', { exact: true }).click();
  await page.getByRole('button', { name: 'Restore version 1' }).click();
  await page.getByText('Restored role version 1.', { exact: true }).waitFor();

  await page.getByText('Skill drafts', { exact: true }).click();
  await page.getByLabel('Skill ID').fill('catalog-check');
  await page.getByLabel('Skill Markdown').fill('# Catalog check\n\nCheck for duplicate titles.');
  await page.getByRole('button', { name: 'Save skill draft' }).click();
  await page.getByText('Skill draft saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Validate skill draft' }).click();
  await page.getByText('Skill draft passed static validation.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Publish skill draft' }).click();
  await page.getByText('Skill version published.', { exact: true }).waitFor();
  await page.getByLabel('Skill Markdown').fill('# Catalog check v2\n\nCheck titles and dates.');
  await page.getByRole('button', { name: 'Save skill draft' }).click();
  await page.getByText('Skill draft saved.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Validate skill draft' }).click();
  await page.getByText('Skill draft passed static validation.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Publish skill draft' }).click();
  await page.getByText('Skill version published.', { exact: true }).waitFor();
  await item.getByText('Pinned skills', { exact: true }).click();
  await item.getByLabel('Skill for Plan the library import').selectOption({ label: 'catalog-check · v2' });
  await item.getByRole('button', { name: 'Pin skill version', exact: true }).click();
  await page.getByText('Work item skill versions updated.', { exact: true }).waitFor();
  await page.getByText('Skill publication history', { exact: true }).click();
  await page.getByRole('button', { name: 'Restore skill version 1', exact: true }).click();
  await page.getByText('Restored skill version 1.', { exact: true }).waitFor();
  await item.getByText('catalog-check · v2 (previous version)', { exact: false }).waitFor({ state: 'attached' });

  await page.locator('#decision-project').selectOption(qualityProject.id);
  const qualityItem = page.locator('#project-work-items > li').filter({
    has: page.locator('strong').filter({ hasText: /^Prove the delivery candidate$/ }),
  });
  await qualityItem.getByText('Developer CI handoff', { exact: true }).click();
  await qualityItem.getByLabel('Commit SHA for Prove the delivery candidate').fill(proofSha);
  await qualityItem.getByLabel('GitHub run ID for Prove the delivery candidate').fill('123');
  await qualityItem.getByRole('button', { name: 'Verify CI handoff' }).click();
  await qualityItem.getByText('Verified and ready for QA', { exact: true }).waitFor();
  await qualityItem.getByText('Manual QA and UAT evidence', { exact: true }).click();
  await qualityItem.getByText('UAT requires a passing manual QA record for this revision.', { exact: true }).waitFor();
  await qualityItem.getByLabel('Outcome for criterion 1').selectOption('passed');
  await qualityItem.getByRole('button', { name: 'Record manual QA', exact: true }).click();
  await qualityItem.getByText('Manual QA: passed · current', { exact: true }).waitFor();
  await qualityItem.getByLabel('UAT outcome').selectOption('passed');
  await qualityItem.getByLabel('UAT manual notes').fill('Owner manually confirmed the expected help text.');
  await qualityItem.getByRole('button', { name: 'Record manual UAT', exact: true }).click();
  await qualityItem.getByText('Manual UAT: passed · current', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByLabel('Owner token').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: authenticated mobile Chromium intake, owner controls, provider plan, references, attempt history, budget incidents, backlog filters, projects, plan import, prerequisites, assignment, roles, employees, sprints, roadmap, conversations, activity, pinned skill versions, CI handoff, and manual acceptance evidence');
} finally {
  await browser?.close();
  await stop?.();
  await new Promise((done) => server.close(done));
  employees.close();
  roles.close();
  acceptance.close();
  handoffs.close();
  skills.close();
  activity.close();
  chat.close();
  planning.close();
  items.close();
  projects.close();
  incidents.close();
  budget.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}
