import { createCipheriv, createDecipheriv, createSecretKey, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const algorithm = 'aes-256-gcm';
const nonceLength = 12;
const tagLength = 16;
const identityPattern = /^[A-Za-z0-9._~-]{1,128}$/;
const credentialPattern = /^[!-~]{1,4096}$/;

export class CredentialVaultError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CredentialVaultError';
  }
}

export function parseCredentialKey(value) {
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)) {
    const key = Buffer.from(value, 'base64url');
    if (key.length === 32 && key.toString('base64url') === value) return key;
    key.fill(0);
  }
  throw new CredentialVaultError('SDLC_CREDENTIAL_KEY must be a 32-byte base64url key without padding.');
}

function authenticatedData(tenant, provider) {
  if (typeof tenant !== 'string' || !identityPattern.test(tenant)
      || typeof provider !== 'string' || !identityPattern.test(provider)) {
    throw new CredentialVaultError('Invalid credential tenant or provider.');
  }
  return Buffer.from(JSON.stringify(['sdlc-provider-credentials', 1, tenant, provider]));
}

export class CredentialVault {
  #db;
  #key;

  constructor(databasePath, { key } = {}) {
    if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
      throw new CredentialVaultError('A 32-byte credential encryption key is required.');
    }
    this.#key = createSecretKey(key);
    try {
      this.#db = new DatabaseSync(databasePath);
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS provider_credentials (
          tenant TEXT NOT NULL,
          provider TEXT NOT NULL,
          nonce BLOB NOT NULL CHECK (length(nonce) = 12),
          tag BLOB NOT NULL CHECK (length(tag) = 16),
          ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 1 AND 4096),
          PRIMARY KEY (tenant, provider)
        ) STRICT;
      `);
    } catch {
      this.#db?.close();
      throw new CredentialVaultError('Could not open the local credential vault.');
    }
  }

  set(tenant, provider, credential) {
    const aad = authenticatedData(tenant, provider);
    if (typeof credential !== 'string' || !credentialPattern.test(credential)) {
      throw new CredentialVaultError('Invalid provider credential.');
    }

    const plaintext = Buffer.from(credential, 'utf8');
    try {
      const nonce = randomBytes(nonceLength);
      const cipher = createCipheriv(algorithm, this.#key, nonce, { authTagLength: tagLength });
      cipher.setAAD(aad);
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      this.#db.prepare(`
        INSERT INTO provider_credentials (tenant, provider, nonce, tag, ciphertext) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (tenant, provider)
        DO UPDATE SET nonce = excluded.nonce, tag = excluded.tag, ciphertext = excluded.ciphertext
      `).run(tenant, provider, nonce, cipher.getAuthTag(), ciphertext);
    } catch {
      throw new CredentialVaultError('Could not save the provider credential.');
    } finally {
      plaintext.fill(0);
    }
  }

  get(tenant, provider) {
    const aad = authenticatedData(tenant, provider);
    let plaintext;
    try {
      const row = this.#db.prepare(`
        SELECT nonce, tag, ciphertext FROM provider_credentials WHERE tenant = ? AND provider = ?
      `).get(tenant, provider);
      if (!row) return null;
      const decipher = createDecipheriv(algorithm, this.#key, row.nonce, { authTagLength: tagLength });
      decipher.setAAD(aad);
      decipher.setAuthTag(row.tag);
      plaintext = decipher.update(row.ciphertext);
      decipher.final();
      return plaintext.toString('utf8');
    } catch {
      throw new CredentialVaultError('Could not read the provider credential.');
    } finally {
      plaintext?.fill(0);
    }
  }

  has(tenant, provider) {
    authenticatedData(tenant, provider);
    try {
      return Boolean(this.#db.prepare(`
        SELECT 1 FROM provider_credentials WHERE tenant = ? AND provider = ?
      `).get(tenant, provider));
    } catch {
      throw new CredentialVaultError('Could not check the provider credential.');
    }
  }

  delete(tenant, provider) {
    authenticatedData(tenant, provider);
    try {
      return this.#db.prepare(`
        DELETE FROM provider_credentials WHERE tenant = ? AND provider = ?
      `).run(tenant, provider).changes > 0;
    } catch {
      throw new CredentialVaultError('Could not remove the provider credential.');
    }
  }

  close() {
    this.#db.close();
  }
}
