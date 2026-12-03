import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
const VALIDATOR = 'local-markdown-v1';
const MAX_BYTES = 64 * 1024;
const summaryColumns = `
  id, revision, latest_version AS latestVersion, active_version AS activeVersion,
  created_at AS createdAt, updated_at AS updatedAt
`;

export class SkillConflictError extends Error {}
export class SkillNotFoundError extends Error {}

function identifier(value) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new TypeError('Invalid skill identifier.');
  return value;
}

function integer(value, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError('Invalid skill revision, version or limit.');
  return value;
}

function checksum(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function metadataValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (value.startsWith("'")) return /^'(?:[^']|'')*'$/.test(value) ? value.slice(1, -1).replaceAll("''", "'") : null;
  // Plain metadata values use the subset shared by YAML and this reader.
  return /^[^\s\[\]{}#&*!|>%@\x60][^\r\n]*$/.test(value) && !/:(?:\s|$)|\s#/.test(value) ? value : null;
}

function evaluateMarkdown(id, content) {
  const errors = [];
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(content)) errors.push('Remove control characters.');
  const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  let bodyOffset = 0;
  if (lines[0] === '---') {
    const closing = lines.indexOf('---', 1);
    if (closing < 0) {
      errors.push('Close the front matter with a line containing only three hyphens.');
    } else {
      bodyOffset = closing + 1;
      const metadata = new Map();
      for (const line of lines.slice(1, closing)) {
        if (!line.trim() || line.trimStart().startsWith('#')) continue;
        const entry = /^(name|description):[ \t]*(.*)$/.exec(line);
        if (!entry || metadata.has(entry[1])) {
          errors.push('Front matter supports one name and one description.');
          break;
        }
        const value = metadataValue(entry[2]);
        if (typeof value !== 'string' || !value.trim() || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) {
          errors.push('Use a single-line string for each front matter value.');
          break;
        }
        metadata.set(entry[1], value);
      }
      if (metadata.get('name') !== id || !metadata.has('description')) {
        errors.push('Front matter requires a name matching the skill ID and a description.');
      }
    }
  }
  if (!lines.slice(bodyOffset).join('\n').trim()) errors.push('Add a Markdown body.');
  return { validator: VALIDATOR, checksum: checksum(content), passed: errors.length === 0, errors };
}

export class SkillRegistry {
  #db;
  #clock;

  constructor(databasePath, { clock = Date.now } = {}) {
    this.#clock = clock;
    this.#db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    try {
      this.#db.exec('PRAGMA busy_timeout = 5000');
      this.#write(() => this.#db.exec(`
        CREATE TABLE IF NOT EXISTS skills (
          tenant TEXT NOT NULL,
          id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision > 0),
          latest_version INTEGER NOT NULL CHECK (latest_version > 0),
          active_version INTEGER CHECK (active_version > 0 AND active_version <= latest_version),
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, id)
        ) STRICT;
        CREATE INDEX IF NOT EXISTS skills_recent ON skills(tenant, updated_at DESC, id);
        CREATE TABLE IF NOT EXISTS skill_versions (
          tenant TEXT NOT NULL,
          skill_id TEXT NOT NULL,
          version INTEGER NOT NULL CHECK (version > 0),
          content BLOB NOT NULL,
          checksum TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, skill_id, version),
          FOREIGN KEY (tenant, skill_id) REFERENCES skills(tenant, id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS skill_events (
          tenant TEXT NOT NULL,
          skill_id TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision > 0),
          version INTEGER NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('drafted', 'evaluated', 'published', 'rolled-back')),
          evaluation TEXT,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (tenant, skill_id, revision),
          FOREIGN KEY (tenant, skill_id, version) REFERENCES skill_versions(tenant, skill_id, version),
          CHECK ((action = 'evaluated') = (evaluation IS NOT NULL))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS skill_version_events ON skill_events(tenant, skill_id, version, action, revision DESC);
        CREATE TRIGGER IF NOT EXISTS skill_versions_no_update BEFORE UPDATE ON skill_versions
          BEGIN SELECT RAISE(ABORT, 'Skill versions are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS skill_versions_no_delete BEFORE DELETE ON skill_versions
          BEGIN SELECT RAISE(ABORT, 'Skill versions are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS skill_events_no_update BEFORE UPDATE ON skill_events
          BEGIN SELECT RAISE(ABORT, 'Skill events are immutable.'); END;
        CREATE TRIGGER IF NOT EXISTS skill_events_no_delete BEFORE DELETE ON skill_events
          BEGIN SELECT RAISE(ABORT, 'Skill events are immutable.'); END;
      `));
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  #write(callback) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #requireCurrent(tenant, id, expectedRevision) {
    const skill = this.get(tenant, id);
    if (!skill) throw new SkillNotFoundError('Skill not found.');
    if (skill.revision !== expectedRevision) throw new SkillConflictError('The skill has changed.');
    return skill;
  }

  #record(tenant, id, revision, version, action, now, evaluation = null) {
    this.#db.prepare(`
      INSERT INTO skill_events (tenant, skill_id, revision, version, action, evaluation, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(tenant, id, revision, version, action, evaluation === null ? null : JSON.stringify(evaluation), now);
  }

  get(tenant, id) {
    const row = this.#db.prepare(`SELECT ${summaryColumns} FROM skills WHERE tenant = ? AND id = ?`)
      .get(identifier(tenant), identifier(id));
    return row ? { ...row } : null;
  }

  list(tenant, { limit = 100 } = {}) {
    return this.#db.prepare(`SELECT ${summaryColumns} FROM skills WHERE tenant = ? ORDER BY updated_at DESC, id LIMIT ?`)
      .all(identifier(tenant), integer(limit, 1, 250)).map((row) => ({ ...row }));
  }

  getVersion(tenant, id, version) {
    const row = this.#db.prepare(`
      SELECT v.version, v.content, v.checksum, v.created_at AS createdAt,
        (SELECT evaluation FROM skill_events AS e WHERE e.tenant = v.tenant AND e.skill_id = v.skill_id
          AND e.version = v.version AND e.action = 'evaluated' ORDER BY revision DESC LIMIT 1) AS evaluation,
        EXISTS(SELECT 1 FROM skill_events AS e WHERE e.tenant = v.tenant AND e.skill_id = v.skill_id
          AND e.version = v.version AND e.action = 'published') AS published
      FROM skill_versions AS v WHERE v.tenant = ? AND v.skill_id = ? AND v.version = ?
    `).get(identifier(tenant), identifier(id), integer(version, 1));
    return row ? {
      ...row, content: Buffer.from(row.content).toString('utf8'),
      evaluation: JSON.parse(row.evaluation), published: Boolean(row.published),
    } : null;
  }

  createDraft(tenant, id, expectedRevision, content) {
    identifier(tenant);
    identifier(id);
    integer(expectedRevision, 0);
    if (typeof content !== 'string' || !content.isWellFormed() || Buffer.byteLength(content) > MAX_BYTES) {
      throw new TypeError('Provide valid UTF-8 Markdown no larger than 64 KiB.');
    }

    return this.#write(() => {
      const current = expectedRevision === 0 ? this.get(tenant, id) : this.#requireCurrent(tenant, id, expectedRevision);
      if (current && expectedRevision === 0) throw new SkillConflictError('Skill already exists.');
      const now = this.#clock();
      const revision = expectedRevision + 1;
      const version = (current?.latestVersion ?? 0) + 1;
      if (current) {
        this.#db.prepare('UPDATE skills SET revision = ?, latest_version = ?, updated_at = ? WHERE tenant = ? AND id = ?')
          .run(revision, version, now, tenant, id);
      } else {
        this.#db.prepare(`
          INSERT INTO skills (tenant, id, revision, latest_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        `).run(tenant, id, revision, version, now, now);
      }
      this.#db.prepare(`
        INSERT INTO skill_versions (tenant, skill_id, version, content, checksum, created_at) VALUES (?, ?, ?, ?, ?, ?)
      `).run(tenant, id, version, Buffer.from(content, 'utf8'), checksum(content), now);
      this.#record(tenant, id, revision, version, 'drafted', now);
      return this.get(tenant, id);
    });
  }

  evaluate(tenant, id, expectedRevision, version) {
    integer(expectedRevision, 1);
    integer(version, 1);
    return this.#write(() => {
      const current = this.#requireCurrent(tenant, id, expectedRevision);
      const target = this.getVersion(tenant, id, version);
      if (!target) throw new SkillNotFoundError('Skill version not found.');
      if (target.evaluation?.validator === VALIDATOR && target.evaluation.checksum === target.checksum) {
        return { ...current, evaluation: target.evaluation };
      }
      const now = this.#clock();
      const revision = current.revision + 1;
      const evaluation = { ...evaluateMarkdown(id, target.content), evaluatedAt: now };
      this.#db.prepare('UPDATE skills SET revision = ?, updated_at = ? WHERE tenant = ? AND id = ?')
        .run(revision, now, tenant, id);
      this.#record(tenant, id, revision, version, 'evaluated', now, evaluation);
      return { ...this.get(tenant, id), evaluation };
    });
  }

  #activate(tenant, id, expectedRevision, version, action) {
    integer(expectedRevision, 1);
    integer(version, 1);
    return this.#write(() => {
      const current = this.#requireCurrent(tenant, id, expectedRevision);
      const target = this.getVersion(tenant, id, version);
      if (!target) throw new SkillNotFoundError('Skill version not found.');
      if (target.evaluation?.validator !== VALIDATOR || target.evaluation.passed !== true ||
          target.evaluation.checksum !== target.checksum || checksum(target.content) !== target.checksum) {
        throw new SkillConflictError('The exact skill version requires a passing evaluation.');
      }
      if (action === 'published' && (current.latestVersion !== version || target.published)) {
        throw new SkillConflictError('Select the latest unpublished skill draft.');
      }
      if (action === 'rolled-back' && (!target.published || current.activeVersion === version)) {
        throw new SkillConflictError('Select a previously published, inactive skill version.');
      }

      const now = this.#clock();
      const revision = current.revision + 1;
      this.#db.prepare('UPDATE skills SET active_version = ?, revision = ?, updated_at = ? WHERE tenant = ? AND id = ?')
        .run(version, revision, now, tenant, id);
      this.#record(tenant, id, revision, version, action, now);
      return this.get(tenant, id);
    });
  }

  publish(tenant, id, expectedRevision, version) {
    return this.#activate(tenant, id, expectedRevision, version, 'published');
  }

  rollback(tenant, id, expectedRevision, version) {
    return this.#activate(tenant, id, expectedRevision, version, 'rolled-back');
  }

  history(tenant, id, { limit = 100 } = {}) {
    return this.#db.prepare(`
      SELECT revision, version, action, evaluation, created_at AS createdAt FROM skill_events
      WHERE tenant = ? AND skill_id = ? ORDER BY revision DESC LIMIT ?
    `).all(identifier(tenant), identifier(id), integer(limit, 1, 250))
      .map((row) => ({ ...row, evaluation: JSON.parse(row.evaluation) }));
  }

  close() {
    this.#db.close();
  }
}
