import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EmployeeStore } from './employees.mjs';
import { ProjectChat, ProjectChatConflictError } from './project-chat.mjs';
import { routeProjectChat } from './project-chat-api.mjs';
import { ProjectRegistry } from './projects.mjs';
import { createIntakeServer } from './server.mjs';
import { TaskStore } from './store.mjs';
import { LOCAL_TENANT } from './intake.mjs';
import { WorkItemConflictError, WorkItemRegistry } from './work-items.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-chat-'));
  const path = join(dir, 'platform.sqlite');
  const projects = new ProjectRegistry(path);
  const workItems = new WorkItemRegistry(path);
  const employees = new EmployeeStore(path, { validateRole: () => true });
  const stores = [projects, workItems, employees];
  let now = 0;
  function reopen() {
    const chat = new ProjectChat(path, { workItems, clock: () => now++ });
    stores.push(chat);
    return chat;
  }
  t.after(() => {
    for (const store of stores.reverse()) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { projects, employees, workItems, reopen, chat: reopen() };
}

function employeeFor(employees, tenant, projectIds) {
  return employees.create(tenant, {
    name: 'Morgan Ellis', roleId: 'catalog-reviewer', roleVersion: 1, department: 'Library', projectIds,
  });
}

test('owner project threads and ordered messages survive reopening with strict scoping', (t) => {
  const { chat, projects, reopen } = fixture(t);
  const project = projects.create('owner', { name: 'Catalog' });
  const another = projects.create('owner', { name: 'Other' });
  assert.equal(chat.createThread('non-owner', project.id, { title: 'Private' }), null);
  const thread = chat.createThread('owner', project.id, { title: ' Catalog import ' });
  assert.equal(thread.title, 'Catalog import');
  const otherThread = chat.createThread('owner', project.id, { title: 'Separate conversation' });
  assert.deepEqual(chat.listThreads('owner', project.id), [otherThread, thread]);

  const first = chat.postMessage('owner', project.id, thread.id, { body: ' Review the catalog. ', author: 'employee' });
  const second = reopen().postMessage('owner', project.id, thread.id, { body: 'Prioritize library titles.' });
  assert.equal(first.body, 'Review the catalog.');
  assert.equal(first.author, 'owner');
  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.deepEqual(chat.listMessages('owner', project.id, thread.id), [second, first]);
  assert.deepEqual(chat.listMessages('owner', project.id, thread.id, { limit: 1 }), [second]);
  assert.deepEqual(chat.listMessages('owner', project.id, thread.id, { beforeSequence: 2 }), [first]);
  assert.deepEqual(chat.listThreads('owner', project.id).map(({ id }) => id), [thread.id, otherThread.id]);
  assert.deepEqual(chat.listMessages('owner', project.id, otherThread.id), []);
  assert.equal(chat.listMessages('owner', another.id, thread.id), null);
  assert.equal(chat.getThread('non-owner', project.id, thread.id), null);
  assert.equal(chat.postMessage('non-owner', project.id, thread.id, { body: 'Cross tenant.' }), null);

  projects.archive('owner', project.id, project.revision);
  assert.throws(() => chat.createThread('owner', project.id, { title: 'Archived' }), ProjectChatConflictError);
  assert.throws(() => chat.postMessage('owner', project.id, thread.id, { body: 'Archived.' }), ProjectChatConflictError);
  assert.deepEqual(chat.listMessages('owner', project.id, thread.id), [second, first]);
});

test('manual assignment atomically links one work item and preserves original audit evidence', (t) => {
  const { chat, projects, employees, workItems, reopen } = fixture(t);
  const { id } = projects.create('owner', { name: 'Catalog' });
  const thread = chat.createThread('owner', id, { title: 'Catalog import' });
  const elsewhere = chat.createThread('owner', id, { title: 'Another conversation' });
  const message = chat.postMessage('owner', id, thread.id, { body: 'Track import validation.' });
  const employee = employeeFor(employees, 'owner', [id]);
  const spec = { kind: 'task', title: 'Validate import', assignedEmployeeId: employee.id };

  assert.equal(chat.createWorkItem('other-tenant', id, thread.id, message.id, spec), null);
  assert.equal(chat.createWorkItem('owner', id, elsewhere.id, message.id, spec), null);
  assert.deepEqual(workItems.list('owner', id), []);
  assert.throws(() => chat.createWorkItem('owner', id, thread.id, message.id, {
    ...spec, assignedEmployeeId: null,
  }), TypeError);
  const outOfScope = employeeFor(employees, 'owner', []);
  assert.throws(() => chat.createWorkItem('owner', id, thread.id, message.id, {
    ...spec, assignedEmployeeId: outOfScope.id,
  }), WorkItemConflictError);
  assert.deepEqual(workItems.list('owner', id), []);

  const { item, assignment } = chat.createWorkItem('owner', id, thread.id, message.id, spec);
  assert.deepEqual(assignment, {
    workItemId: item.id,
    workItemRevision: item.revision,
    assignedEmployeeId: employee.id,
    assignedEmployeeName: employee.name,
    assignedAt: item.createdAt,
  });
  assert.equal(item.assignedEmployeeId, employee.id);
  assert.deepEqual(workItems.listEvents('owner', id, item.id).map(({ snapshot }) => snapshot), [item]);
  assert.throws(() => reopen().createWorkItem('owner', id, thread.id, message.id, spec), ProjectChatConflictError);
  assert.deepEqual(workItems.list('owner', id), [item]);

  const changed = workItems.update('owner', id, item.id, item.revision, { assignedEmployeeId: null });
  assert.equal(changed.assignedEmployeeId, null);
  assert.deepEqual(reopen().listMessages('owner', id, thread.id), [{ ...message, assignment }]);
});

test('project chat routes return scoped envelopes and safe errors', async (t) => {
  const { chat, projects, employees } = fixture(t);
  const project = projects.create('owner', { name: 'Catalog' });
  const employee = employeeFor(employees, 'owner', [project.id]);
  const threads = `/api/projects/${project.id}/chat/threads`;
  const call = (pathname, method = 'GET', body, searchParams, tenant = 'owner') =>
    routeProjectChat({ chat, tenant, pathname, method, readJson: async () => body, searchParams });

  assert.equal(await call('/api/projects'), null);
  assert.deepEqual(await call(threads), { status: 200, data: { threads: [] } });
  assert.equal((await call(threads, 'POST', { title: ' ' })).status, 400);
  const created = await call(threads, 'POST', { title: 'Conversation' });
  assert.equal(created.status, 201);
  const thread = `${threads}/${created.data.thread.id}`;
  assert.deepEqual(await call(thread), { status: 200, data: created.data });
  const messages = `${thread}/messages`;
  assert.equal((await call(messages, 'GET', undefined, new URLSearchParams('limit=0'))).status, 400);
  assert.equal((await call(messages, 'GET', undefined, undefined, 'other-tenant')).status, 404);
  const posted = await call(messages, 'POST', { body: 'Track catalog import.' });
  assert.equal(posted.status, 201);
  const conversion = `${messages}/${posted.data.message.id}/work-item`;
  const payload = { kind: 'task', title: 'Track catalog import', assignedEmployeeId: employee.id };
  assert.equal((await call(conversion, 'POST', payload)).status, 201);
  assert.equal((await call(conversion, 'POST', payload)).status, 409);
  assert.equal((await call(messages)).data.messages[0].assignment.assignedEmployeeId, employee.id);
});

test('the HTTP server accepts conversation requests only from the local owner', async (t) => {
  const { chat, projects, workItems } = fixture(t);
  const project = projects.create(LOCAL_TENANT, { name: 'Catalog' });
  const other = projects.create('other-tenant', { name: 'Private' });
  const store = new TaskStore(':memory:');
  const ownerToken = 'test-owner-token-with-more-than-32-characters';
  const server = createIntakeServer({ ownerToken, store, chat, projects, items: workItems });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/projects`;
  const threads = `${base}/${project.id}/chat/threads`;
  const privateThreads = `${base}/${other.id}/chat/threads`;
  const authorized = { headers: { authorization: `Bearer ${ownerToken}` } };
  assert.equal((await fetch(threads)).status, 401);
  assert.equal((await fetch(privateThreads, authorized)).status, 404);
  const created = await fetch(threads, {
    method: 'POST',
    headers: { ...authorized.headers, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Owner conversation', tenant: 'other-tenant' }),
  });
  assert.equal(created.status, 201);
  const { thread } = await created.json();
  assert.equal(thread.projectId, project.id);
  const messages = await fetch(`${threads}/${thread.id}/messages?limit=1`, authorized);
  assert.deepEqual(await messages.json(), { messages: [] });
});
