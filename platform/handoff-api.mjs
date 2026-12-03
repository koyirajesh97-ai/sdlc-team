import { HandoffConflictError, HandoffNotFoundError, HandoffVerificationError } from './handoffs.mjs';

const handoffPath = /^\/api\/projects\/([\w-]{1,128})\/work-items\/([\w-]{1,128})\/handoff$/;
const missing = { status: 404, data: { error: 'Project or work item not found.' } };

export async function routeHandoff({ handoffs, handoffProjectId, items, tenant, pathname, method, readJson }) {
  const match = handoffPath.exec(pathname);
  if (!match || !handoffs || !items) return null;
  const [, projectId, itemId] = match;
  if (!items.get(tenant, projectId, itemId)) return missing;
  const verificationEnabled = projectId === handoffProjectId;
  if (method === 'GET') {
    const handoff = handoffs.get(tenant, projectId, itemId);
    return { status: 200, data: { handoff, verificationEnabled } };
  }
  if (method !== 'POST') return missing;
  if (!verificationEnabled) {
    return { status: 409, data: { error: 'Configure a trusted GitHub policy for this project first.' } };
  }
  try {
    const { expectedRevision, commitSha, runId } = await readJson();
    const handoff = await handoffs.create(tenant, projectId, itemId, { expectedRevision, commitSha, runId });
    return { status: 200, data: { handoff, verificationEnabled } };
  } catch (error) {
    if (error instanceof HandoffNotFoundError) return missing;
    if (error instanceof TypeError) return { status: 400, data: { error: error.message } };
    if (error instanceof HandoffConflictError || error instanceof HandoffVerificationError) {
      return { status: 409, data: { error: error.message } };
    }
    throw error;
  }
}
