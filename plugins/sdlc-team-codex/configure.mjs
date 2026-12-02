import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveSettings, validateSettings } from './settings.mjs';

function configure() {
  const settings = validateSettings({ ownerToken: process.env.SDLC_OWNER_TOKEN, port: process.env.SDLC_PORT });
  const cliEnv = { ...process.env };
  delete cliEnv.SDLC_OWNER_TOKEN;
  delete cliEnv.OPENAI_API_KEY;
  let registration;
  try {
    registration = JSON.parse(execFileSync('codex', ['mcp', 'get', 'sdlc-intake', '--json'], {
      encoding: 'utf8',
      env: cliEnv,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }));
  } catch {
    throw new Error('Install sdlc-team@sdlc-team-local using the Codex CLI before running this setup.');
  }
  const transport = registration.transport;
  if (!registration.enabled || transport?.type !== 'stdio' || !transport.env?.PLUGIN_DATA) {
    throw new Error('The active sdlc-intake registration does not expose a Codex plugin data directory.');
  }

  const file = resolveSettings(transport.env.PLUGIN_DATA);
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(dir, '.settings-'));
  try {
    const draft = join(temp, 'settings.json');
    writeFileSync(draft, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
    renameSync(draft, file);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  console.log('Saved the loopback intake settings. Start a new Codex session to load them.');
}

try {
  configure();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
