import { SkillConflictError, SkillNotFoundError } from './skills-registry.mjs';

const root = '/api/skills';
const item = /^\/api\/skills\/([A-Za-z0-9][A-Za-z0-9._~-]{0,127})\/(draft|evaluate|publish|rollback|history|versions\/([1-9][0-9]{0,15}))$/;
const reply = (data, status = 200) => ({ status, data });
const missing = () => reply({ error: 'Skill or skill version not found.' }, 404);

export async function routeSkills({ skills, tenant, pathname, method, readJson }) {
  if (!skills) return null;
  if (pathname === root && method === 'GET') {
    const summaries = skills.list(tenant).map((skill) => ({
      ...skill, latestPublished: skills.getVersion(tenant, skill.id, skill.latestVersion).published,
    }));
    return reply({ skills: summaries });
  }
  const match = item.exec(pathname);
  if (!match) return null;
  const [, id, action, versionSegment] = match;
  try {
    if (method === 'GET' && versionSegment) {
      const version = skills.getVersion(tenant, id, Number(versionSegment));
      return version ? reply({ version }) : missing();
    }
    if (method === 'GET' && action === 'history') {
      return skills.get(tenant, id) ? reply({ history: skills.history(tenant, id) }) : missing();
    }
    if (method === 'POST' && ['draft', 'evaluate', 'publish', 'rollback'].includes(action)) {
      const body = await readJson();
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TypeError('Invalid skill request.');
      const { revision, version, content } = body;
      const allowed = action === 'draft' ? ['revision', 'content'] : ['revision', 'version'];
      if (Object.keys(body).some((key) => !allowed.includes(key))) throw new TypeError('Invalid skill request fields.');
      if (action === 'draft') return reply({ skill: skills.createDraft(tenant, id, revision, content) }, 201);
      return reply({ skill: skills[action](tenant, id, revision, version) });
    }
    return missing();
  } catch (error) {
    if (error instanceof SkillNotFoundError) return missing();
    if (error instanceof SkillConflictError) return reply({ error: error.message }, 409);
    if (error instanceof TypeError) return reply({ error: error.message }, 400);
    throw error;
  }
}
