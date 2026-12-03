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
const roles = new RoleRegistry(database);
const employees = new EmployeeStore(database, { validateRole: roles.isAssignable.bind(roles) });
const server = createIntakeServer({ store, budget, incidents, projects, roles, employees, items, ownerToken: token });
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

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByLabel('Owner token').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: authenticated mobile Chromium intake, owner controls, provider plan, references, attempt history, budget incidents, backlog filters, projects, plan import, prerequisites, assignment, roles and employee records');
} finally {
  await browser?.close();
  await stop?.();
  await new Promise((done) => server.close(done));
  employees.close();
  roles.close();
  items.close();
  projects.close();
  incidents.close();
  budget.close();
  store.close();
  await rm(directory, { recursive: true, force: true });
}
