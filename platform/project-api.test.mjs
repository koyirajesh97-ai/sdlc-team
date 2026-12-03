import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { ProjectRegistry } from './projects.mjs';
import { createIntakeServer } from './server.mjs';
import { TaskStore } from './store.mjs';

const ownerToken = 'test-owner-token-with-more-than-32-characters';

async function listen(t) {
  const store = new TaskStore(':memory:');
  const projects = new ProjectRegistry(':memory:');
  const server = createIntakeServer({ store, projects, ownerToken });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    projects.close();
  });

  async function request(path, { method = 'GET', body, authenticated = true, headers = {} } = {}) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        ...(authenticated && { authorization: `Bearer ${ownerToken}` }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  return { projects, request };
}

test('owner creates, updates and archives projects with revision checks', async (t) => {
  const { request } = await listen(t);
  const path = '/api/projects';
  assert.equal((await request(path, { authenticated: false })).status, 401);
  assert.equal((await request(path, {
    method: 'POST', body: { name: 'Blocked' }, authenticated: false,
  })).status, 401);
  assert.equal((await request(path, { headers: { origin: 'https://example.org' } })).status, 403);
  assert.deepEqual(await request(path), { status: 200, data: { projects: [] } });
  assert.equal((await request(path, { method: 'POST', body: [] })).status, 400);
  const created = await request(path, { method: 'POST', body: { name: ' Library ', tenant: 'another-tenant' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.project.name, 'Library');
  const item = `${path}/${created.data.project.id}`;
  assert.deepEqual(await request(item), { status: 200, data: created.data });

  const updated = await request(item, { method: 'PATCH', body: { revision: 1, description: 'Inventory' } });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.project.description, 'Inventory');
  assert.equal(updated.data.project.revision, 2);
  assert.equal((await request(item, { method: 'PATCH', body: { revision: 1, name: 'Stale edit' } })).status, 409);
  assert.equal((await request(`${item}/archive`, { method: 'POST', body: { revision: '2' } })).status, 400);

  const archived = await request(`${item}/archive`, { method: 'POST', body: { revision: 2 } });
  assert.equal(archived.status, 200);
  assert.equal(typeof archived.data.project.archivedAt, 'number');
  assert.deepEqual((await request(path)).data.projects, []);
  assert.deepEqual((await request(`${path}?includeArchived=true`)).data.projects, [archived.data.project]);
  assert.equal((await request(`${path}?includeArchived=undefined`)).status, 400);
});

test('owner appends and pages revisioned decisions without cross-tenant exposure', async (t) => {
  const { projects, request } = await listen(t);
  const hidden = projects.create('another-tenant', { name: 'Private' });
  const privatePath = `/api/projects/${hidden.id}`;
  assert.equal((await request(privatePath)).status, 404);
  assert.equal((await request(`${privatePath}/decisions`)).status, 404);
  assert.equal((await request(`${privatePath}/decisions`, {
    method: 'POST', body: { revision: 1, title: 'Private', body: 'Private' },
  })).status, 404);
  assert.equal((await request('/api/projects')).data.projects.length, 0);

  const { data: { project } } = await request('/api/projects', { method: 'POST', body: { name: 'Project' } });
  const path = `/api/projects/${project.id}/decisions`;
  const first = await request(path, { method: 'POST', body: { revision: 1, title: 'Storage', body: 'SQLite.' } });
  assert.equal(first.status, 201);
  assert.equal(first.data.project.revision, 2);
  assert.equal(first.data.decision.revision, 2);
  assert.equal((await request(path, {
    method: 'POST', body: { revision: 1, title: 'Stale', body: 'Stale.' },
  })).status, 409);
  const second = await request(path, { method: 'POST', body: { revision: 2, title: 'Runtime', body: 'Node.js.' } });
  assert.equal(second.status, 201);
  assert.deepEqual((await request(`${path}?limit=1`)).data.decisions, [second.data.decision]);
  assert.deepEqual((await request(`${path}?beforeRevision=3`)).data.decisions, [first.data.decision]);
  assert.equal((await request(`${path}?limit=251`)).status, 400);
  assert.equal((await request(`${path}?beforeRevision=-1`)).status, 400);
  const archived = await request(`/api/projects/${project.id}/archive`, { method: 'POST', body: { revision: 3 } });
  assert.equal(archived.status, 200);
  assert.deepEqual((await request(path)).data.decisions, [second.data.decision, first.data.decision]);
});

test('unexpected database failures use the server error response', async (t) => {
  const { projects, request } = await listen(t);
  t.mock.method(projects, 'list', () => { throw new Error('private database detail'); });
  const response = await request('/api/projects');
  assert.equal(response.status, 500);
  assert.doesNotMatch(JSON.stringify(response.data), /private database detail/);
});
