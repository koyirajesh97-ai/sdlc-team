import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { databasePath } from './config.mjs';
import { createIntakeServer } from './server.mjs';
import { TaskStore } from './store.mjs';
import { createOpenAIPlanner } from './provider.mjs';
import { LOCAL_TENANT, startIntakeWorker } from './intake.mjs';
import { IncidentStore } from './incidents.mjs';
import { EmployeeStore } from './employees.mjs';
import { WorkItemRegistry } from './work-items.mjs';
import { PlanningRegistry } from './planning.mjs';
import { ProjectChat } from './project-chat.mjs';
import { ProjectActivity } from './project-activity.mjs';
import { ProjectRegistry } from './projects.mjs';
import { AcceptanceRegistry } from './acceptance.mjs';
import { DeveloperHandoffs } from './handoffs.mjs';
import { loadPolicy } from './quality-policy.mjs';
import { SkillRegistry } from './skills-registry.mjs';
import { RoleRegistry } from './roles.mjs';
import { IntakeBudget } from './budget.mjs';
import { CredentialVault, parseCredentialKey } from './credentials.mjs';

async function main() {
  process.umask(0o077);
  const port = Number(process.env.SDLC_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SDLC_PORT must be an integer between 1 and 65535.');
  }
  const qualityProjectId = process.env.SDLC_QUALITY_PROJECT_ID;
  const qualityPolicyPath = process.env.SDLC_QUALITY_POLICY_FILE;
  if (Boolean(qualityProjectId) !== Boolean(qualityPolicyPath)) {
    throw new Error('Set both SDLC_QUALITY_PROJECT_ID and SDLC_QUALITY_POLICY_FILE to enable CI verification.');
  }
  let qualityPolicy = null;
  if (qualityPolicyPath) {
    try {
      qualityPolicy = await loadPolicy(qualityPolicyPath);
    } catch {
      throw new Error('Could not load the trusted GitHub CI policy.');
    }
    if (!qualityPolicy || typeof qualityPolicy !== 'object' || Array.isArray(qualityPolicy)) {
      throw new Error('The trusted GitHub CI policy must be a JSON object.');
    }
  }
  await mkdir(dirname(databasePath), { recursive: true });
  let apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey && process.env.SDLC_CREDENTIAL_KEY !== undefined) {
    const vault = new CredentialVault(databasePath, { key: parseCredentialKey(process.env.SDLC_CREDENTIAL_KEY) });
    try {
      apiKey = vault.get(LOCAL_TENANT, 'openai');
    } finally {
      vault.close();
    }
  }
  const plan = apiKey ? createOpenAIPlanner({ apiKey, model: process.env.SDLC_OPENAI_MODEL }) : null;
  const store = new TaskStore(databasePath);
  let server;
  let budget;
  let incidents;
  let projects;
  let planning;
  let chat;
  let activity;
  let items;
  let roles;
  let skills;
  let handoffs;
  let acceptance;
  let employees;
  try {
    budget = new IntakeBudget(databasePath);
    incidents = new IncidentStore(databasePath);
    projects = new ProjectRegistry(databasePath);
    items = new WorkItemRegistry(databasePath);
    handoffs = new DeveloperHandoffs(databasePath, {
      policyForProject: (tenant, projectId) => tenant === LOCAL_TENANT && projectId === qualityProjectId && qualityPolicy
        ? { policy: qualityPolicy, token: process.env.SDLC_GITHUB_READ_TOKEN } : null,
    });
    acceptance = new AcceptanceRegistry(databasePath);
    planning = new PlanningRegistry(databasePath);
    chat = new ProjectChat(databasePath, { workItems: items });
    activity = new ProjectActivity(databasePath);
    roles = new RoleRegistry(databasePath);
    skills = new SkillRegistry(databasePath);
    employees = new EmployeeStore(databasePath, {
      validateRole: (tenant, id, version) => roles.isAssignable(tenant, id, version),
    });
    const cap = process.env.SDLC_INTAKE_BUDGET_MICROS;
    const perRequest = process.env.SDLC_INTAKE_REQUEST_MICROS;
    if (cap !== undefined || perRequest !== undefined) budget.configure(LOCAL_TENANT, cap, perRequest);
    server = createIntakeServer({
      store, budget, incidents, projects, roles, employees, items, planning, chat, activity, skills, handoffs, acceptance, handoffProjectId: qualityProjectId,
      planningEnabled: Boolean(plan), ownerToken: process.env.SDLC_OWNER_TOKEN,
    });
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', done);
    });
  } catch (error) {
    employees?.close();
    skills?.close();
    roles?.close();
    activity?.close();
    chat?.close();
    planning?.close();
    acceptance?.close();
    handoffs?.close();
    items?.close();
    projects?.close();
    incidents?.close();
    budget?.close();
    store.close();
    throw error;
  }

  const stopWorker = plan && startIntakeWorker(store, plan, {
    budget,
    onError: () => console.error('The intake worker encountered a storage or lease error.'),
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const closed = new Promise((done) => server.close(done));
    if (stopWorker) await stopWorker();
    await closed;
    employees?.close();
    skills?.close();
    roles?.close();
    activity?.close();
    chat?.close();
    planning?.close();
    acceptance?.close();
    handoffs?.close();
    items?.close();
    projects?.close();
    incidents?.close();
    budget?.close();
    store.close();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (!plan) console.log('Provider planning is paused until an OpenAI key is configured.');
  console.log(`Product intake is listening on http://127.0.0.1:${port}/`);
}

main().catch((error) => {
  console.error(error.code ? 'The intake server could not open its local database or listener.' : error.message);
  process.exitCode = 1;
});
