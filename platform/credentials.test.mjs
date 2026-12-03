import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { CredentialVault, CredentialVaultError, parseCredentialKey } from './credentials.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-vault-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'workspace.sqlite'), key: randomBytes(32) };
}

test('accepts only canonical, unpadded 256-bit base64url credential keys', () => {
  const key = randomBytes(32);
  assert.deepEqual(parseCredentialKey(key.toString('base64url')), key);
  for (const invalid of [undefined, '', key.toString('base64url') + '=', 'a'.repeat(43), 'private-message']) {
    assert.throws(() => parseCredentialKey(invalid), error =>
      error instanceof CredentialVaultError && !error.message.includes('private-message'));
  }
});

test('stores only encrypted values and preserves isolation across tenant and provider', t => {
  const { dir, file, key } = fixture(t);
  const first = 'synthetic-test-credential-one';
  const second = 'synthetic-test-credential-two';
  const vault = new CredentialVault(file, { key });
  assert.equal(vault.get('tenant-a', 'openai'), null);
  vault.set('tenant-a', 'openai', first);
  vault.set('tenant-b', 'openai', second);
  vault.set('tenant-a', 'anthropic', second);
  assert.equal(vault.has('tenant-a', 'openai'), true);
  assert.equal(vault.has('tenant-b', 'anthropic'), false);
  vault.close();

  for (const name of readdirSync(dir)) {
    const raw = readFileSync(join(dir, name));
    assert.equal(raw.includes(first), false);
    assert.equal(raw.includes(second), false);
  }

  const reopened = new CredentialVault(file, { key });
  try {
    assert.equal(reopened.get('tenant-a', 'openai'), first);
    assert.equal(reopened.get('tenant-b', 'openai'), second);
    assert.equal(reopened.get('tenant-a', 'anthropic'), second);
    assert.equal(reopened.get('tenant-b', 'anthropic'), null);
    reopened.set('tenant-a', 'openai', second);
    assert.equal(reopened.get('tenant-a', 'openai'), second);
    assert.equal(reopened.delete('tenant-a', 'openai'), true);
    assert.equal(reopened.delete('tenant-a', 'openai'), false);
    assert.equal(reopened.get('tenant-b', 'openai'), second);
  } finally {
    reopened.close();
  }
});

test('uses a new nonce on replacement and rejects corrupted or relocated records', t => {
  const { file, key } = fixture(t);
  const vault = new CredentialVault(file, { key });
  const db = new DatabaseSync(file);
  try {
    vault.set('tenant-a', 'openai', 'synthetic-same-credential');
    const read = db.prepare('SELECT nonce FROM provider_credentials WHERE tenant = ? AND provider = ?');
    const first = read.get('tenant-a', 'openai').nonce;
    vault.set('tenant-a', 'openai', 'synthetic-same-credential');
    assert.notDeepEqual(read.get('tenant-a', 'openai').nonce, first);

    const copy = db.prepare(`
      INSERT INTO provider_credentials (tenant, provider, nonce, tag, ciphertext)
      SELECT ?, ?, nonce, tag, ciphertext FROM provider_credentials WHERE tenant = 'tenant-a' AND provider = 'openai'
    `);
    copy.run('tenant-b', 'openai');
    copy.run('tenant-a', 'anthropic');
    assert.throws(() => vault.get('tenant-b', 'openai'), CredentialVaultError);
    assert.throws(() => vault.get('tenant-a', 'anthropic'), CredentialVaultError);
    db.exec("UPDATE provider_credentials SET tag = zeroblob(16) WHERE tenant = 'tenant-a' AND provider = 'openai'");
    assert.throws(() => vault.get('tenant-a', 'openai'), { message: 'Could not read the provider credential.' });
  } finally {
    db.close();
    vault.close();
  }
});

test('a different encryption key cannot decrypt a valid record', t => {
  const { file, key } = fixture(t);
  const vault = new CredentialVault(file, { key });
  vault.set('local', 'openai', 'synthetic-secret');
  vault.close();
  const reader = new CredentialVault(file, { key: randomBytes(32) });
  try {
    assert.throws(() => reader.get('local', 'openai'), { message: 'Could not read the provider credential.' });
  } finally {
    reader.close();
  }
});

test('vault validation errors omit caller data', () => {
  const vault = new CredentialVault(':memory:', { key: randomBytes(32) });
  try {
    assert.throws(() => vault.set('local', 'openai', 'bad synthetic credential'), {
      message: 'Invalid provider credential.',
    });
    assert.throws(() => vault.get('bad tenant', 'openai'), {
      message: 'Invalid credential tenant or provider.',
    });
  } finally {
    vault.close();
  }
});
