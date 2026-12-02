import { Agent, request as httpRequest } from 'node:http';
import { createInterface } from 'node:readline';
import { loadSettings } from './settings.mjs';

const protocols = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const tools = [
  {
    name: 'submit_intake',
    description: 'Queue a product idea for discovery in the local SDLC Team platform. This uses the configured discovery provider.',
    inputSchema: {
      type: 'object',
      properties: {
        idea: { type: 'string', minLength: 1, maxLength: 4000 },
        idempotencyKey: { type: 'string', pattern: '^[A-Za-z0-9._~-]{1,128}$' },
      },
      required: ['idea'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'get_intake',
    description: 'Get a saved product intake task and any recorded output by task ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'list_intakes',
    description: 'List saved product intake tasks in this SDLC Team workspace.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

const identifier = /^[A-Za-z0-9_-]{1,128}$/;
const idempotencyKey = /^[A-Za-z0-9._~-]{1,128}$/;
const settings = loadSettings();
const agent = new Agent({ keepAlive: true });
const maxResponseBytes = 8 * 1024 * 1024;
const platformErrors = new Map([
  [400, 'The local platform rejected the intake request. Check the idea length or task ID.'],
  [401, 'The local platform rejected the owner token. Check the Codex process configuration.'],
  [403, 'The local platform denied access to this request.'],
  [404, 'No intake with this ID was found.'],
  [409, 'This idempotency key is already associated with a different intake.'],
  [429, 'The local platform is busy. Check saved intakes before retrying.'],
]);

function toolReply(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

function platformRequest(path, options, body) {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      ...options,
      hostname: '127.0.0.1',
      port: settings.port,
      path,
      agent,
      signal: AbortSignal.timeout(5000),
    }, async response => {
      try {
        const status = response.statusCode;
        if (status < 200 || status >= 300) {
          response.destroy();
          resolve({ status });
          return;
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > maxResponseBytes) throw new Error('Response too large.');
          chunks.push(chunk);
        }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve({ status, data });
      } catch (error) {
        reject(error);
      }
    });
    request.once('error', reject);
    request.end(body);
  });
}

async function callTool(params) {
  const { name, arguments: args = {} } = params ?? {};
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) return toolReply('Unknown SDLC Team tool.', true);
  if (!args || typeof args !== 'object' || Array.isArray(args)
      || Object.keys(args).some((key) => !Object.hasOwn(tool.inputSchema.properties, key))) {
    return toolReply('Invalid tool arguments.', true);
  }

  let path = '/api/intakes';
  const request = { method: 'GET', headers: {} };
  let body;
  if (name === 'submit_intake') {
    if (typeof args.idea !== 'string' || !args.idea.trim() || args.idea.length > 4000) {
      return toolReply('Provide a product idea between 1 and 4,000 characters.', true);
    }
    if (args.idempotencyKey !== undefined) {
      if (typeof args.idempotencyKey !== 'string' || !idempotencyKey.test(args.idempotencyKey)) {
        return toolReply('Invalid idempotency key.', true);
      }
      request.headers['Idempotency-Key'] = args.idempotencyKey;
    }
    request.method = 'POST';
    request.headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ idea: args.idea.trim() });
  }
  if (name === 'get_intake') {
    if (typeof args.id !== 'string' || !identifier.test(args.id)) return toolReply('Invalid task ID.', true);
    path += '/' + args.id;
  }

  if (!settings) return toolReply('Configure the installed SDLC Team plugin and restart Codex.', true);
  // Only the fixed loopback origin receives the owner token. Redirects are disabled.
  request.headers.Authorization = 'Bearer ' + settings.ownerToken;
  try {
    const { status, data } = await platformRequest(path, request, body);
    if (status < 200 || status >= 300) {
      return toolReply(platformErrors.get(status) || 'The local platform could not process this request.', true);
    }
    return toolReply(JSON.stringify(data));
  } catch {
    return toolReply('The local platform did not return a valid response. Check saved intakes before retrying a submission.', true);
  }
}

function write(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}

async function handle(line) {
  let request;
  try {
    if (line.length > 65536) throw new Error('Request too large');
    request = JSON.parse(line);
  } catch {
    write({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
    return;
  }
  const { id, method, params } = request ?? {};
  if (request?.jsonrpc !== '2.0' || typeof method !== 'string') {
    write({ id: null, error: { code: -32600, message: 'Invalid request' } });
    return;
  }
  if (id === undefined) return;

  let result;
  switch (method) {
    case 'initialize':
      result = {
        protocolVersion: protocols.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'sdlc-intake', version: '0.1.0' },
      };
      break;
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools };
      break;
    case 'tools/call':
      result = await callTool(params);
      break;
    default:
      write({ id, error: { code: -32601, message: 'Method not found' } });
      return;
  }
  write({ id, result });
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  await handle(line);
}
