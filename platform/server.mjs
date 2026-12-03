import { routeAcceptance } from './acceptance-api.mjs';
import { routeHandoff } from './handoff-api.mjs';
import { routeSkills } from './skills-registry-api.mjs';
import { routePlanning } from './planning-api.mjs';
import { routeProjectChat } from './project-chat-api.mjs';
import { routeProjectActivity } from './project-activity-api.mjs';
import { readImplementationBacklog } from './backlog.mjs';
import { routeWorkItems } from './work-item-api.mjs';
import { routeProjects } from './project-api.mjs';
import { routeOrganization } from './organization-api.mjs';
import { normalizeDiscoverySources } from './discovery-sources.mjs';
import { timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { INTAKE_KIND, LOCAL_TENANT } from './intake.mjs';
import { TaskConflictError } from './store.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/acceptance-evidence.js', ['acceptance-evidence.js', 'text/javascript; charset=utf-8']],
  ['/developer-handoff.js', ['developer-handoff.js', 'text/javascript; charset=utf-8']],
  ['/skill-studio.js', ['skill-studio.js', 'text/javascript; charset=utf-8']],
  ['/project-planning.js', ['project-planning.js', 'text/javascript; charset=utf-8']],
  ['/project-chat.js', ['project-chat.js', 'text/javascript; charset=utf-8']],
  ['/project-events.js', ['project-events.js', 'text/javascript; charset=utf-8']],
  ['/plan-project.js', ['plan-project.js', 'text/javascript; charset=utf-8']],
  ['/project-work.js', ['project-work.js', 'text/javascript; charset=utf-8']],
  ['/organization.js', ['organization.js', 'text/javascript; charset=utf-8']],
  ['/operations.js', ['operations.js', 'text/javascript; charset=utf-8']],
  ['/backlog.js', ['backlog.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const MAX_REQUEST_BYTES = 48_000;

function hash(value) {
  return createHash('sha256').update(value).digest();
}

function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

class RequestFailure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request, maxBytes = MAX_REQUEST_BYTES) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestFailure(415, 'Submit the request as application/json.');
  }
  const chunks = [];
  let length = 0;
  for await (const buffer of request.iterator({ destroyOnReturn: false })) {
    length += buffer.length;
    if (length > maxBytes) throw new RequestFailure(413, 'Request is too large.');
    chunks.push(buffer);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestFailure(400, 'Invalid JSON.');
  }
  return body;
}

async function readIdea(request) {
  const body = await readJson(request);
  if (typeof body?.idea !== 'string' || body.idea.trim().length === 0 || body.idea.length > 4000) {
    throw new RequestFailure(400, 'Enter a product idea of 1–4,000 characters.');
  }
  const idea = body.idea.trim();
  try {
    const sources = normalizeDiscoverySources(body.sources);
    return sources.length ? { idea, sources } : { idea };
  } catch (error) {
    if (error instanceof TypeError) throw new RequestFailure(400, error.message);
    throw error;
  }
}

function publicTask(task) {
  const { id, kind, status, input, output, error, createdAt, updatedAt, attempt, maxAttempts, dependsOn } = task;
  return { id, kind, status, input, output, error, createdAt, updatedAt, attempt, maxAttempts, dependsOn };
}

export function createIntakeServer({ store, ownerToken, budget, incidents, projects, roles, employees, items, planning, chat, activity, skills, handoffs, acceptance, handoffProjectId, planningEnabled = true }) {
  if (typeof ownerToken !== 'string' || !/^[A-Za-z0-9._~-]{32,256}$/.test(ownerToken)) {
    throw new Error('Set SDLC_OWNER_TOKEN to a random URL-safe token of at least 32 characters.');
  }
  const expectedToken = hash(`Bearer ${ownerToken}`);

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (request, response) => {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    const host = `127.0.0.1:${request.socket.localPort}`;
    if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== `http://${host}`)) {
      return json(response, 403, { error: 'Access is limited to the local intake server.' });
    }

    try {
      const separator = request.url.indexOf('?');
      const pathname = separator < 0 ? request.url : request.url.slice(0, separator);
      const asset = request.method === 'GET' && assets.get(pathname);
      if (asset) {
        const [file, type] = asset;
        const body = await readFile(new URL(`./public/${file}`, import.meta.url));
        response.writeHead(200, { 'content-type': type });
        response.end(body);
        return;
      }
      if (!pathname.startsWith('/api/')) throw new RequestFailure(404, 'Page not found.');
      if (!timingSafeEqual(hash(request.headers.authorization ?? ''), expectedToken)) {
        throw new RequestFailure(401, 'Enter the local owner token to access product intake.');
      }
      const route = { tenant: LOCAL_TENANT, pathname, method: request.method, readJson: async () => {
        const skillDraft = /^\/api\/skills\/[^/]+\/draft$/.test(pathname);
        const body = await readJson(request, skillDraft ? 400_000 : MAX_REQUEST_BYTES);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new RequestFailure(400, 'Submit a JSON object.');
        }
        return body;
      } };
      const searchParams = new URLSearchParams(separator < 0 ? '' : request.url.slice(separator + 1));
      const workspaceResponse = await routeProjects({ ...route, projects, searchParams })
        ?? await routeHandoff({ ...route, handoffs, handoffProjectId, items })
        ?? await routeAcceptance({ ...route, acceptance, items })
        ?? await routeWorkItems({ ...route, items, employees, skills, searchParams })
        ?? await routePlanning({ ...route, planning })
        ?? await routeProjectChat({ ...route, chat, searchParams })
        ?? await routeProjectActivity({ ...route, activity, searchParams })
        ?? await routeSkills({ ...route, skills })
        ?? await routeOrganization({ ...route, roles, employees, projects });
      if (workspaceResponse) return json(response, workspaceResponse.status, workspaceResponse.data);
      if (pathname === '/api/implementation-backlog' && request.method === 'GET') {
        return json(response, 200, await readImplementationBacklog());
      }
      if (pathname === '/api/intake-budget' && request.method === 'GET') {
        return json(response, 200, { budget: budget?.snapshot(LOCAL_TENANT) ?? null, usage: budget?.usage(LOCAL_TENANT) ?? null });
      }
      if (pathname === '/api/incidents' && request.method === 'GET') {
        return json(response, 200, { incidents: incidents?.list(LOCAL_TENANT) ?? [], openCount: incidents?.countOpen(LOCAL_TENANT) ?? 0 });
      }
      const incidentAction = /^\/api\/incidents\/([\w-]{1,128})\/(acknowledge|resolve)$/.exec(pathname);
      if (incidentAction && request.method === 'POST') {
        const [, id, action] = incidentAction;
        const incident = incidents?.transition(LOCAL_TENANT, id, action);
        if (!incident) throw new RequestFailure(409, 'The incident is unavailable or changed state.');
        return json(response, 200, { incident });
      }
      const attempts = /^\/api\/intakes\/([\w-]{1,128})\/attempts$/.exec(pathname);
      if (attempts && request.method === 'GET') {
        const [, id] = attempts;
        if (store.get(LOCAL_TENANT, id)?.kind !== INTAKE_KIND) throw new RequestFailure(404, 'Intake not found.');
        const history = store.history(LOCAL_TENANT, id).map(({ checkpoint, ...attempt }) => attempt);
        return json(response, 200, { attempts: history });
      }
      if (pathname === '/api/intakes' && request.method === 'GET') {
        const tasks = store.list(LOCAL_TENANT, { limit: 100, kind: INTAKE_KIND })
          .filter((task) => task.kind === INTAKE_KIND);
        const data = { tasks: tasks.map(publicTask) };
        if (!planningEnabled) data.planningEnabled = false;
        return json(response, 200, data);
      }
      if (pathname === '/api/intakes' && request.method === 'POST') {
        const input = await readIdea(request);
        const idempotencyKey = request.headers['idempotency-key'];
        if (idempotencyKey !== undefined && !/^[A-Za-z0-9._~-]{1,128}$/.test(idempotencyKey)) {
          throw new RequestFailure(400, 'Invalid idempotency key.');
        }
        const task = store.create(LOCAL_TENANT, {
          kind: INTAKE_KIND,
          input,
          idempotencyKey: idempotencyKey && `intake:${idempotencyKey}`,
          maxAttempts: 3,
        });
        return json(response, 202, { task: publicTask(task) });
      }
      const control = /^\/api\/intakes\/([\w-]{1,128})\/(pause|resume|cancel)$/.exec(pathname);
      if (control && request.method === 'POST') {
        const [, id, action] = control;
        if (store.get(LOCAL_TENANT, id)?.kind !== INTAKE_KIND) {
          throw new RequestFailure(404, 'Intake not found.');
        }
        const task = store[action](LOCAL_TENANT, id);
        if (!task) throw new RequestFailure(409, 'The intake changed state. Refresh and try again.');
        return json(response, 200, { task: publicTask(task) });
      }
      const match = /^\/api\/intakes\/([\w-]{1,128})$/.exec(pathname);
      if (match && request.method === 'GET') {
        const task = store.get(LOCAL_TENANT, match[1]);
        if (task?.kind === INTAKE_KIND) return json(response, 200, { task: publicTask(task) });
      }
      throw new RequestFailure(404, 'Intake not found.');
    } catch (error) {
      if (error instanceof RequestFailure) {
        if (error.status === 413) response.setHeader('connection', 'close');
        return json(response, error.status, { error: error.message });
      }
      if (error instanceof TaskConflictError) {
        return json(response, 409, { error: 'This submission key belongs to a different idea.' });
      }
      return json(response, 500, { error: 'The intake service could not complete this request.' });
    }
  });
  return server;
}
