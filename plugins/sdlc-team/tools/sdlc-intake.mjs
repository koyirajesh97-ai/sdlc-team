#!/usr/bin/env node
import { Agent, request } from 'node:http';

const taskId = /^[A-Za-z0-9_-]{1,128}$/;
const keyPattern = /^[A-Za-z0-9._~-]{1,128}$/;

async function readIdea() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 24_000) throw new Error('Intake input is too large.');
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Pass a JSON object on stdin.');
  }
  if (!data || typeof data.idea !== 'string' || !data.idea.trim() || data.idea.length > 4000) {
    throw new Error('Provide a nonempty idea of at most 4,000 characters.');
  }
  if (typeof data.idempotencyKey !== 'string' || !keyPattern.test(data.idempotencyKey)) {
    throw new Error('Provide a valid idempotencyKey for the submission.');
  }
  return data;
}

function fetchIntakes(options, body) {
  return new Promise((resolve, reject) => {
    const agent = new Agent();
    const httpRequest = request({
      ...options,
      hostname: '127.0.0.1',
      agent,
      signal: AbortSignal.timeout(5000),
    }, async response => {
      try {
        if (response.statusCode === 401) throw new Error('The platform rejected SDLC_OWNER_TOKEN.');
        if (response.statusCode === 404) throw new Error('Intake not found.');
        if (response.statusCode === 409) throw new Error('This key belongs to another submission.');
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw new Error('The local platform rejected the intake request.');
        }
        let size = 0;
        const chunks = [];
        for await (const chunk of response) {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) throw new Error('The intake response is too large.');
          chunks.push(chunk);
        }
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error instanceof SyntaxError ? new Error('The platform returned invalid JSON.') : error);
      } finally {
        agent.destroy();
      }
    });
    httpRequest.on('error', () => {
      agent.destroy();
      reject(new Error('Could not reach the local platform. Check saved intakes before retrying a submission.'));
    });
    httpRequest.end(body);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const [verb, id] = args;
  if (!(args.length === 1 && ['submit', 'list'].includes(verb))
      && !(args.length === 2 && verb === 'get' && taskId.test(id))) {
    throw new Error('Usage: sdlc-intake.mjs submit|list|get <task-id>. Pass submit JSON on stdin.');
  }
  const ownerToken = process.env.SDLC_OWNER_TOKEN;
  const port = Number(process.env.SDLC_PORT ?? 4317);
  if (!ownerToken || !/^[A-Za-z0-9._~-]{32,256}$/.test(ownerToken)) {
    throw new Error('Set SDLC_OWNER_TOKEN in the Claude Code process environment.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SDLC_PORT must be an integer between 1 and 65535.');
  }

  const options = { port, method: 'GET', path: '/api/intakes', headers: { Authorization: 'Bearer ' + ownerToken } };
  let body;
  if (verb === 'submit') {
    const { idea, idempotencyKey } = await readIdea();
    body = JSON.stringify({ idea: idea.trim() });
    options.method = 'POST';
    options.headers['Content-Type'] = 'application/json';
    options.headers['Idempotency-Key'] = idempotencyKey;
  }
  if (verb === 'get') options.path += '/' + id;
  const result = await fetchIntakes(options, body);
  console.log(JSON.stringify(result));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
