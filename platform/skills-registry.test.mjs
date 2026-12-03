import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { routeSkills } from './skills-registry-api.mjs';
import { SkillConflictError, SkillNotFoundError, SkillRegistry } from './skills-registry.mjs';

const markdown = '---\nname: release-notes\ndescription: "Draft release notes"\n---\n\n# Release notes\n\nUse verified changes.\n';

function database(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sdlc-skills-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return join(directory, 'registry.sqlite');
}

test('requires same-version evaluation and preserves exact imported Markdown across restart', (t) => {
  const path = database(t);
  const registry = new SkillRegistry(path, { clock: () => 1000 });
  const firstSource = markdown.replaceAll('\n', '\r\n');
  try {
    const draft = registry.createDraft('one', 'release-notes', 0, firstSource);
    assert.equal(draft.revision, 1);
    assert.equal(draft.activeVersion, null);
    assert.throws(() => registry.publish('one', 'release-notes', 1, 1), SkillConflictError);
    const first = registry.evaluate('one', 'release-notes', 1, 1);
    assert.equal(first.revision, 2);
    assert.equal(first.evaluation.passed, true);
    assert.equal(first.evaluation.checksum, registry.getVersion('one', 'release-notes', 1).checksum);
    assert.equal(registry.evaluate('one', 'release-notes', 2, 1).revision, 2);
    assert.equal(registry.publish('one', 'release-notes', 2, 1).activeVersion, 1);

    registry.createDraft('one', 'release-notes', 3, '# Notes v2\n\nInclude the date.');
    assert.throws(() => registry.publish('one', 'release-notes', 4, 2), SkillConflictError);
    registry.evaluate('one', 'release-notes', 4, 2);
    assert.throws(() => registry.rollback('one', 'release-notes', 5, 2), SkillConflictError);
    assert.equal(registry.publish('one', 'release-notes', 5, 2).activeVersion, 2);
    assert.equal(registry.rollback('one', 'release-notes', 6, 1).activeVersion, 1);
  } finally {
    registry.close();
  }

  const reopened = new SkillRegistry(path);
  t.after(() => reopened.close());
  assert.equal(reopened.get('one', 'release-notes').revision, 7);
  const exported = reopened.getVersion('one', 'release-notes', 1);
  assert.equal(exported.content, firstSource);
  assert.equal(exported.published, true);
  reopened.createDraft('two', 'release-notes', 0, exported.content);
  assert.equal(reopened.getVersion('two', 'release-notes', 1).checksum, exported.checksum);
  assert.equal(reopened.getVersion('two', 'release-notes', 1).evaluation, null);
  assert.deepEqual(reopened.history('one', 'release-notes').map(({ version, action }) => [version, action]), [
    [1, 'rolled-back'], [2, 'published'], [2, 'evaluated'], [2, 'drafted'], [1, 'published'], [1, 'evaluated'], [1, 'drafted'],
  ]);
});

test('saves failed evaluations while rejecting grants, invalid metadata and empty bodies', (t) => {
  const registry = new SkillRegistry(database(t));
  t.after(() => registry.close());
  const invalid = [
    markdown.replace('---\n\n#', 'allowed-tools: Read\n---\n\n#'),
    markdown.replace('name: release-notes', 'name: other'),
    markdown.replace('description: "Draft release notes"', 'description: ["Draft release notes"]'),
    markdown.replace('---\n\n#', '\n#'),
    markdown.split('\n\n')[0],
    '\u0000Malformed Markdown',
  ];
  for (const [index, content] of invalid.entries()) {
    const draft = registry.createDraft('one', 'release-notes', index * 2, content);
    assert.equal(registry.getVersion('one', 'release-notes', draft.latestVersion).content, content);
    const result = registry.evaluate('one', 'release-notes', draft.revision, draft.latestVersion);
    assert.equal(result.evaluation.passed, false);
    assert.ok(result.evaluation.errors.length > 0);
    assert.throws(() => registry.publish('one', 'release-notes', result.revision, draft.latestVersion), SkillConflictError);
  }
  assert.equal(registry.get('one', 'release-notes').activeVersion, null);
  assert.throws(() => registry.createDraft('one', 'oversized', 0, 'é'.repeat(32 * 1024 + 1)), TypeError);
});

test('versions, history and publication are isolated between tenants and fenced by revision', (t) => {
  const path = database(t);
  const writer = new SkillRegistry(path);
  const reader = new SkillRegistry(path);
  t.after(() => { writer.close(); reader.close(); });
  writer.createDraft('one', 'release-notes', 0, markdown);
  reader.createDraft('two', 'release-notes', 0, '# Another tenant');
  writer.evaluate('one', 'release-notes', 1, 1);
  assert.throws(() => reader.createDraft('one', 'release-notes', 1, '# Old'), SkillConflictError);
  assert.throws(() => reader.publish('one', 'release-notes', 1, 1), SkillConflictError);
  assert.throws(() => reader.evaluate('three', 'release-notes', 1, 1), SkillNotFoundError);
  assert.equal(reader.getVersion('two', 'release-notes', 1).content, '# Another tenant');
  assert.equal(reader.getVersion('two', 'release-notes', 1).evaluation, null);
  assert.equal(reader.getVersion('three', 'release-notes', 1), null);
  assert.deepEqual(reader.history('three', 'release-notes'), []);
});

test('owner API wires draft, validation, publication, version export and history', async (t) => {
  const skills = new SkillRegistry(database(t));
  t.after(() => skills.close());
  const endpoint = (path = '', method = 'GET', body, tenant = 'one') => routeSkills({
    skills, tenant, pathname: '/api/skills' + path, method, readJson: async () => body,
  });
  const id = '/release-notes';
  const draft = await endpoint(id + '/draft', 'POST', { revision: 0, content: markdown });
  assert.equal(draft.status, 201);
  assert.equal((await endpoint(id + '/publish', 'POST', { revision: 1, version: 1 })).status, 409);
  assert.equal((await endpoint(id + '/evaluate', 'POST', { revision: 1, version: 1, passed: true })).status, 400);
  const evaluated = await endpoint(id + '/evaluate', 'POST', { revision: 1, version: 1 });
  assert.equal(evaluated.data.skill.evaluation.passed, true);
  const published = await endpoint(id + '/publish', 'POST', { revision: 2, version: 1 });
  assert.equal(published.data.skill.activeVersion, 1);
  assert.equal((await endpoint()).data.skills.length, 1);
  assert.equal((await endpoint(id + '/versions/1')).data.version.content, markdown);
  assert.equal((await endpoint(id + '/versions/1', 'GET', null, 'two')).status, 404);
  assert.equal((await endpoint(id + '/history')).data.history.length, 3);
});
