import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { databasePath } from './config.mjs';
import { CredentialVault, parseCredentialKey } from './credentials.mjs';
import { LOCAL_TENANT } from './intake.mjs';

async function readCredential() {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 4096) throw new Error('Credential exceeds the maximum input size.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
  process.umask(0o077);
  const [operation, provider, ...extra] = process.argv.slice(2);
  if (!['set', 'delete'].includes(operation) || provider !== 'openai' || extra.length) {
    throw new Error('Usage: node platform/configure-provider.mjs set|delete openai');
  }
  const key = parseCredentialKey(process.env.SDLC_CREDENTIAL_KEY);
  const secret = operation === 'set' ? await readCredential() : null;
  await mkdir(dirname(databasePath), { recursive: true });
  const vault = new CredentialVault(databasePath, { key });
  try {
    if (operation === 'set') {
      vault.set(LOCAL_TENANT, provider, secret);
      console.log('Saved the encrypted OpenAI credential.');
    } else {
      const removed = vault.delete(LOCAL_TENANT, provider);
      console.log(removed ? 'Deleted the stored OpenAI credential.' : 'No OpenAI credential is stored.');
    }
  } finally {
    vault.close();
  }
}

main().catch((error) => {
  console.error(error.code ? 'The provider credential could not be configured.' : error.message);
  process.exitCode = 1;
});
