import { ProjectChatConflictError } from './project-chat.mjs';
import { WorkItemConflictError } from './work-items.mjs';

const path = /^\/api\/projects\/([\w-]{1,128})\/chat\/threads(?:\/([\w-]{1,128})(?:\/(messages)(?:\/([\w-]{1,128})\/work-item)?)?)?$/;
const reply = (status, data) => ({ status, data });
const missing = () => reply(404, { error: 'Project conversation not found.' });

function parameter(params, name) {
  const raw = params?.get(name);
  if (raw === undefined || raw === null) return undefined;
  const value = Number(raw);
  if (!/^[1-9][0-9]*$/u.test(raw) || !Number.isSafeInteger(value)) {
    throw new TypeError('Invalid conversation pagination parameter.');
  }
  return value;
}

export async function routeProjectChat({ chat, tenant, pathname, method, readJson, searchParams }) {
  const match = chat && path.exec(pathname);
  if (!match) return null;
  const [, projectId, threadId, messagePath, messageId] = match;

  try {
    if (!threadId && method === 'GET') {
      const threads = chat.listThreads(tenant, projectId, { limit: parameter(searchParams, 'limit') });
      return threads ? reply(200, { threads }) : missing();
    }
    if (!threadId && method === 'POST') {
      const thread = chat.createThread(tenant, projectId, await readJson());
      return thread ? reply(201, { thread }) : missing();
    }
    if (!messagePath && method === 'GET') {
      const thread = chat.getThread(tenant, projectId, threadId);
      return thread ? reply(200, { thread }) : missing();
    }
    if (messageId && method === 'POST') {
      const linked = chat.createWorkItem(tenant, projectId, threadId, messageId, await readJson());
      return linked ? reply(201, linked) : missing();
    }
    if (messagePath && !messageId && method === 'GET') {
      const messages = chat.listMessages(tenant, projectId, threadId, {
        limit: parameter(searchParams, 'limit'), beforeSequence: parameter(searchParams, 'beforeSequence'),
      });
      return messages ? reply(200, { messages }) : missing();
    }
    if (messagePath && !messageId && method === 'POST') {
      const message = chat.postMessage(tenant, projectId, threadId, await readJson());
      return message ? reply(201, { message }) : missing();
    }
    return missing();
  } catch (error) {
    if (error instanceof ProjectChatConflictError || error instanceof WorkItemConflictError) {
      return reply(409, { error: error.message });
    }
    if (error instanceof TypeError) return reply(400, { error: 'Invalid project conversation request.' });
    throw error;
  }
}
