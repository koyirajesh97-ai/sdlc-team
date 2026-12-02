import { readImplementationBacklog } from './backlog.mjs';
import { timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { INTAKE_KIND, LOCAL_TENANT } from './intake.mjs';
import { TaskConflictError } from './store.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/backlog.js', ['backlog.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);
const MAX_REQUEST_BYTES = 24_000;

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

async function readIdea(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestFailure(415, 'Submit the idea as application/json.');
  }
  const chunks = [];
  let length = 0;
  for await (const buffer of request.iterator({ destroyOnReturn: false })) {
    length += buffer.length;
    if (length > MAX_REQUEST_BYTES) throw new RequestFailure(413, 'Request is too large.');
    chunks.push(buffer);
  }

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestFailure(400, 'Invalid JSON.');
  }
  if (typeof body?.idea !== 'string' || body.idea.trim().length === 0 || body.idea.length > 4000) {
    throw new RequestFailure(400, 'Enter a product idea of 1–4,000 characters.');
  }
  return body.idea.trim();
}

function publicTask(task) {
  const { id, kind, status, input, output, error, createdAt, updatedAt, attempt, maxAttempts, dependsOn } = task;
  return { id, kind, status, input, output, error, createdAt, updatedAt, attempt, maxAttempts, dependsOn };
}

export function createIntakeServer({ store, ownerToken }) {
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
      const pathname = request.url.split('?')[0];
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
      if (pathname === '/api/implementation-backlog' && request.method === 'GET') {
        return json(response, 200, await readImplementationBacklog());
      }
      if (pathname === '/api/intakes' && request.method === 'GET') {
        const tasks = store.list(LOCAL_TENANT, { limit: 100, kind: INTAKE_KIND })
          .filter((task) => task.kind === INTAKE_KIND);
        return json(response, 200, { tasks: tasks.map(publicTask) });
      }
      if (pathname === '/api/intakes' && request.method === 'POST') {
        const idea = await readIdea(request);
        const idempotencyKey = request.headers['idempotency-key'];
        if (idempotencyKey !== undefined && !/^[A-Za-z0-9._~-]{1,128}$/.test(idempotencyKey)) {
          throw new RequestFailure(400, 'Invalid idempotency key.');
        }
        const task = store.create(LOCAL_TENANT, {
          kind: INTAKE_KIND,
          input: { idea },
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
