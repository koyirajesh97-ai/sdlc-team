import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { readImplementationBacklog } from '../backlog.mjs';
import { createIntakeServer } from '../server.mjs';
import { TaskStore } from '../store.mjs';
import { createOpenAIPlanner } from '../provider.mjs';
import { startIntakeWorker } from '../intake.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const { tasks } = await readImplementationBacklog();
const token = 'test-owner-token-with-more-than-32-characters';
const store = new TaskStore(':memory:');
const server = createIntakeServer({ store, ownerToken: token });
const plan = {
  vision: 'Improve library search',
  requirements: ['Search books by title'],
  backlog: [{ title: 'Find a book', description: 'Offer title search', acceptanceCriteria: ['Matching titles are shown'] }],
  openQuestions: [],
};
const planner = createOpenAIPlanner({ apiKey: 'synthetic-key', fetchImpl: async () => Response.json({
  status: 'completed',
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

  stop = startIntakeWorker(store, planner, { pollMs: 50 });
  await page.getByLabel('Describe what to build and who will use it').fill('A searchable library catalog');
  await page.getByRole('button', { name: 'Generate product plan' }).click();
  await page.getByText(plan.vision, { exact: true }).waitFor();
  await page.getByText(plan.backlog[0].title, { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByLabel('Owner token').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: authenticated mobile Chromium intake, owner controls, provider-response rendering, backlog search/filter, disconnect');
} finally {
  await browser?.close();
  await stop?.();
  await new Promise((done) => server.close(done));
  store.close();
}
