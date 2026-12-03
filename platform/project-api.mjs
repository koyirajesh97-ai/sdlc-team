import { ProjectConflictError } from './projects.mjs';

const root = '/api/projects';
const itemPath = /^\/api\/projects\/([\w-]{1,128})(?:\/(archive|decisions))?$/;
const invalid = () => ({ status: 400, data: { error: 'Invalid project request.' } });
const missing = () => ({ status: 404, data: { error: 'Project not found.' } });

function integerParameter(params, name) {
  const value = params?.get(name);
  if (value === null || value === undefined) return undefined;
  if (!/^[1-9][0-9]*$/u.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new TypeError('Invalid numeric project parameter.');
  }
  return Number(value);
}

function archiveFilter(params) {
  const value = params?.get('includeArchived');
  if (value === 'true') return true;
  if (value === 'false' || value === null || value === undefined) return false;
  throw new TypeError('Invalid project archive filter.');
}

function result(status, data) {
  return { status, data };
}

export async function routeProjects({ projects, tenant, pathname, method, readJson, searchParams }) {
  if (!projects) return null;
  const match = itemPath.exec(pathname);
  const [, id, action] = match ?? [];
  const listing = pathname === root;
  if (!listing && !match) return null;

  const create = listing && method === 'POST';
  const update = id && !action && method === 'PATCH';
  const archive = action === 'archive' && method === 'POST';
  const append = action === 'decisions' && method === 'POST';
  let body;
  if (create || update || archive || append) {
    body = await readJson();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  }

  try {
    if (create) {
      return result(201, { project: projects.create(tenant, body) });
    }
    if (listing && method === 'GET') {
      return result(200, { projects: projects.list(tenant, {
        includeArchived: archiveFilter(searchParams),
        limit: integerParameter(searchParams, 'limit'),
      }) });
    }
    if (id && !action && method === 'GET') {
      const project = projects.get(tenant, id);
      return project ? result(200, { project }) : missing();
    }
    if (update || archive) {
      const project = update
        ? projects.update(tenant, id, body.revision, body)
        : projects.archive(tenant, id, body.revision);
      return project ? result(200, { project }) : missing();
    }
    if (action === 'decisions' && method === 'GET') {
      const decisions = projects.listDecisions(tenant, id, {
        limit: integerParameter(searchParams, 'limit'),
        beforeRevision: integerParameter(searchParams, 'beforeRevision'),
      });
      return decisions ? result(200, { decisions }) : missing();
    }
    if (append) {
      const decision = projects.addDecision(tenant, id, body.revision, body);
      return decision ? result(201, decision) : missing();
    }
    return null;
  } catch (error) {
    if (error instanceof ProjectConflictError) {
      return { status: 409, data: { error: 'The project changed or is archived.' } };
    }
    if (error instanceof TypeError) return invalid();
    throw error;
  }
}
