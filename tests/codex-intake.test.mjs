import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createIntakeServer } from '../platform/server.mjs';
import { TaskStore } from '../platform/store.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const pluginDir = join(repo, 'plugins/sdlc-team-codex');
const token = 'synthetic-codex-smoke-owner-token';

function jsonRpc(t, command, args, env, useJsonRpc = true) {
  const child = spawn(command, args, {
    cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  const pending = new Map();
  let id = 0;
  const reader = createInterface({ input: child.stdout });
  reader.on('line', line => {
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
  });
  t.after(async () => {
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    reader.close();
  });
  return async (method, params, notification = false) => {
    const request = { method, params };
    if (useJsonRpc) request.jsonrpc = '2.0';
    if (!notification) request.id = ++id;
    const result = notification ? null : new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(request.id);
        reject(new Error('No response to ' + method + '\n' + stderr));
      }, 8_000);
      pending.set(request.id, message => {
        clearTimeout(timer);
        pending.delete(request.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      });
    });
    child.stdin.write(JSON.stringify(request) + '\n');
    return result;
  };
}

async function startIntake(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-codex-test-'));
  const store = new TaskStore(join(dir, 'test.sqlite'));
  const app = createIntakeServer({ store, ownerToken: token });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => {
    await new Promise(resolve => { app.close(resolve); app.closeAllConnections(); });
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, port: app.address().port };
}

async function verifyIntakes(call) {
  const args = { idea: 'Create a recipe organizer', idempotencyKey: 'example-discovery' };
  const accepted = await call('submit_intake', args);
  assert.equal(accepted.isError, false, JSON.stringify(accepted));
  const { task } = JSON.parse(accepted.content[0].text);
  assert.equal(task.input.idea, args.idea);
  const repeated = await call('submit_intake', args);
  assert.equal(JSON.parse(repeated.content[0].text).task.id, task.id);

  const retrieved = await call('get_intake', { id: task.id });
  assert.equal(JSON.parse(retrieved.content[0].text).task.id, task.id);
  const listed = await call('list_intakes', {});
  assert.deepEqual(JSON.parse(listed.content[0].text).tasks.map(item => item.id), [task.id]);
  const missing = await call('get_intake', { id: 'missing' });
  assert.equal(missing.isError, true);
  const invalid = await call('submit_intake', { idea: '' });
  assert.equal(invalid.isError, true);
}

test('MCP transport submits and reads the same persisted intake over the owner API', async t => {
  const { dir, port } = await startIntake(t);
  writeFileSync(join(dir, 'intake-settings.json'), JSON.stringify({ ownerToken: token, port }), { mode: 0o600 });
  const rpc = jsonRpc(t, process.execPath, [join(pluginDir, 'intake-mcp.mjs')], {
    ...process.env, PLUGIN_DATA: dir,
  });
  const initialized = await rpc('initialize', { protocolVersion: '2025-11-25' });
  assert.equal(initialized.protocolVersion, '2025-11-25');
  await rpc('notifications/initialized', undefined, true);
  const { tools } = await rpc('tools/list', {});
  assert.deepEqual(tools.map(tool => tool.name), ['submit_intake', 'get_intake', 'list_intakes']);
  await verifyIntakes((name, args) => rpc('tools/call', { name, arguments: args }));
});

test('Codex installs the plugin, discovers the skill, and calls the tool bundle', {
  skip: process.env.SDLC_VERIFY_CODEX !== '1',
}, async t => {
  const { dir, port } = await startIntake(t);
  const env = {
    ...process.env, CODEX_HOME: dir,
    SDLC_PORT: String(port), SDLC_OWNER_TOKEN: token, RUST_LOG: 'error',
  };
  const runOpts = { cwd: repo, env, encoding: 'utf8', timeout: 10_000 };
  execFileSync('codex', ['plugin', 'marketplace', 'add', repo, '--json'], runOpts);
  execFileSync('codex', ['plugin', 'add', 'sdlc-team@sdlc-team-local', '--json'], runOpts);
  execFileSync(process.execPath, [join(pluginDir, 'configure.mjs')], runOpts);

  const rpc = jsonRpc(t, 'codex', ['app-server'], env, false);
  await rpc('initialize', { clientInfo: { name: 'sdlc-intake-test', version: '0.1.0' } });
  await rpc('initialized', undefined, true);
  const skills = await rpc('skills/list', { cwds: [repo], forceReload: true });
  assert.match(JSON.stringify(skills), /project-intake/);
  const { thread } = await rpc('thread/start', { cwd: repo, ephemeral: true, sandbox: 'read-only' });
  const server = 'sdlc-intake';
  const status = await rpc('mcpServerStatus/list', { threadId: thread.id, serverName: server });
  assert.match(JSON.stringify(status), /submit_intake/);
  await verifyIntakes(async (tool, args) => {
    const reply = await rpc('mcpServer/tool/call', { threadId: thread.id, server, tool, arguments: args });
    return reply.result ?? reply;
  });
});
