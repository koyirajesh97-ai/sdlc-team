import { WorkItemConflictError, workItemTransitions } from './work-items.mjs';

const path = /^\/api\/projects\/([\w-]{1,128})\/work-items(?:\/([\w-]{1,128})(?:\/(state|history))?)?$/;
const result = (status, data) => ({ status, data });
const missing = () => result(404, { error: 'Project or work item not found.' });

export async function routeWorkItems({ items, employees, tenant, pathname, method, readJson, searchParams }) {
  const match = path.exec(pathname);
  if (!items || !match) return null;
  const [, projectId, id, action] = match;
  try {
    if (!id && method === 'GET') {
      const list = items.list(tenant, projectId, {
        kind: searchParams.get('kind') ?? undefined, state: searchParams.get('state') ?? undefined,
      });
      return list ? result(200, { items: list, transitions: workItemTransitions,
        assignees: employees ? items.assignees(tenant, projectId) : [] }) : missing();
    }
    if (!id && method === 'POST') {
      const created = items.create(tenant, projectId, await readJson());
      return created ? result(201, { item: created }) : missing();
    }
    if (!action && method === 'GET') {
      const item = items.get(tenant, projectId, id);
      return item ? result(200, { item }) : missing();
    }
    if (!action && method === 'PATCH') {
      const { revision, ...patch } = await readJson();
      const item = items.update(tenant, projectId, id, revision, patch);
      return item ? result(200, { item }) : missing();
    }
    if (action === 'state' && method === 'POST') {
      const { revision, state } = await readJson();
      const item = items.transition(tenant, projectId, id, revision, state);
      return item ? result(200, { item }) : missing();
    }
    if (action === 'history' && method === 'GET') {
      const history = items.listEvents(tenant, projectId, id);
      return history ? result(200, { history }) : missing();
    }
    return missing();
  } catch (error) {
    if (error instanceof WorkItemConflictError) return result(409, { error: error.message });
    if (error instanceof TypeError) return result(400, { error: error.message });
    throw error;
  }
}
