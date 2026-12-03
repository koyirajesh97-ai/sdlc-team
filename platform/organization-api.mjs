import { EmployeeConflictError, EmployeeNotFoundError } from './employees.mjs';
import { RoleConflictError, RoleNotFoundError } from './roles.mjs';

const item = /^\/api\/(roles|employees)\/([A-Za-z0-9._~-]{1,128})(?:\/(draft|publish|rollback|versions|history|offboard))?$/;
const reply = (data, status = 200) => ({ status, data });
const missing = () => reply({ error: 'Organization record not found.' }, 404);

function checkProjectIds(projects, tenant, record, existing = []) {
  if (record.projectIds === undefined) return;
  if (!Array.isArray(record.projectIds)) throw new TypeError('Project assignments must be a list.');
  for (const id of record.projectIds) {
    if (existing.includes(id)) continue;
    const project = projects?.get(tenant, id);
    if (!project || project.archivedAt !== null) throw new TypeError('An assigned project is unavailable.');
  }
}

export async function routeOrganization({ roles, employees, projects, tenant, pathname, method, readJson }) {
  if (!roles || !employees) return null;
  try {
    if (pathname === '/api/roles' && method === 'GET') {
      const records = roles.list(tenant).map((role) => ({
        ...role, latestPublished: roles.getVersion(tenant, role.id, role.latestVersion).published,
      }));
      return reply({ roles: records });
    }
    if (pathname === '/api/employees' && method === 'GET') return reply({ employees: employees.list(tenant) });
    if (pathname === '/api/employees' && method === 'POST') {
      const body = await readJson();
      checkProjectIds(projects, tenant, body);
      return reply({ employee: employees.create(tenant, body) }, 201);
    }
    const match = item.exec(pathname);
    if (!match) return null;
    const [, resource, id, action] = match;
    if (resource === 'roles') {
      if (!action && method === 'GET') {
        const role = roles.get(tenant, id);
        return role ? reply({ role }) : missing();
      }
      if (action === 'versions' && method === 'GET') {
        if (!roles.get(tenant, id)) return missing();
        return reply({ versions: roles.history(tenant, id) });
      }
      if (['draft', 'publish', 'rollback'].includes(action) && method === 'POST') {
        const { revision, version, definition } = await readJson();
        if (action === 'draft') return reply({ role: roles.createDraft(tenant, id, revision, definition) }, 201);
        return reply({ role: roles[action](tenant, id, revision, version) });
      }
    }
    if (resource === 'employees') {
      if (!action && method === 'GET') {
        const employee = employees.get(tenant, id);
        return employee ? reply({ employee }) : missing();
      }
      if (!action && method === 'PATCH') {
        const { version, ...patch } = await readJson();
        const current = employees.get(tenant, id);
        if (!current) return missing();
        checkProjectIds(projects, tenant, patch, current.projectIds);
        return reply({ employee: employees.update(tenant, id, version, patch) });
      }
      if (action === 'offboard' && method === 'POST') {
        const { version } = await readJson();
        return reply({ employee: employees.offboard(tenant, id, version) });
      }
      if (action === 'history' && method === 'GET') {
        if (!employees.get(tenant, id)) return missing();
        return reply({ history: employees.history(tenant, id) });
      }
    }
    return missing();
  } catch (error) {
    if (error instanceof RoleNotFoundError || error instanceof EmployeeNotFoundError) return missing();
    if (error instanceof RoleConflictError || error instanceof EmployeeConflictError) {
      return reply({ error: error.message }, 409);
    }
    if (error instanceof TypeError) return reply({ error: error.message }, 400);
    throw error;
  }
}
