import { AcceptanceConflictError, AcceptanceNotFoundError } from './acceptance.mjs';

const path = /^\/api\/projects\/([\w-]{1,128})\/work-items\/([\w-]{1,128})\/acceptance\/(qa|uat)$/;
const missing = { status: 404, data: { error: 'Project or work item not found.' } };

export async function routeAcceptance({ acceptance, items, tenant, pathname, method, readJson }) {
  const match = path.exec(pathname);
  if (!match || !acceptance || !items) return null;
  const [, projectId, itemId, stage] = match;
  if (!items.get(tenant, projectId, itemId)) return missing;
  try {
    if (method === 'GET') {
      return { status: 200, data: { record: acceptance.get(tenant, projectId, itemId, stage) } };
    }
    if (method === 'POST') {
      const { expectedRevision, commitSha, outcome, criteriaResults, notes } = await readJson();
      const record = acceptance.create(tenant, projectId, itemId, stage, {
        expectedRevision, commitSha, outcome, criteriaResults, notes,
      });
      return { status: 200, data: { record } };
    }
    return missing;
  } catch (error) {
    if (error instanceof AcceptanceNotFoundError) return missing;
    if (error instanceof TypeError) return { status: 400, data: { error: error.message } };
    if (error instanceof AcceptanceConflictError) return { status: 409, data: { error: error.message } };
    throw error;
  }
}
