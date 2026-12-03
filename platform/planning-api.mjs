import { PlanningConflictError } from './planning.mjs';

const path = /^\/api\/projects\/([\w-]{1,128})\/(sprints|milestones)(?:\/([\w-]{1,128}))?$/;
const missing = { status: 404, data: { error: 'Project or planning record not found.' } };

export async function routePlanning({ planning, tenant, pathname, method, readJson }) {
  if (!planning) return null;
  const match = path.exec(pathname);
  if (!match) return null;
  const [, projectId, resource, id] = match;
  const sprint = resource === 'sprints';
  const field = sprint ? 'sprint' : 'milestone';
  try {
    if (!id && method === 'GET') {
      const list = sprint ? planning.listSprints(tenant, projectId) : planning.listMilestones(tenant, projectId);
      return list ? { status: 200, data: { [resource]: list } } : missing;
    }
    if (!id && method === 'POST') {
      const body = await readJson();
      const row = sprint ? planning.createSprint(tenant, projectId, body) : planning.createMilestone(tenant, projectId, body);
      return row ? { status: 201, data: { [field]: row } } : missing;
    }
    if (id && method === 'PATCH') {
      const { revision, ...patch } = await readJson();
      const row = sprint ? planning.updateSprint(tenant, projectId, id, revision, patch)
        : planning.updateMilestone(tenant, projectId, id, revision, patch);
      return row ? { status: 200, data: { [field]: row } } : missing;
    }
    return missing;
  } catch (error) {
    if (error instanceof PlanningConflictError) return { status: 409, data: { error: error.message } };
    if (error instanceof TypeError) return { status: 400, data: { error: error.message } };
    throw error;
  }
}
