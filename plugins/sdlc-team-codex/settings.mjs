import { constants, fstatSync, openSync, readFileSync, closeSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export const settingsFile = 'intake-settings.json';

export function resolveSettings(dataDir) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('Codex did not supply an absolute plugin data directory.');
  return join(dataDir, settingsFile);
}

export function validateSettings({ ownerToken, port = 4317 }) {
  if (typeof ownerToken !== 'string' || !/^[A-Za-z0-9._~-]{32,256}$/.test(ownerToken)) {
    throw new Error('SDLC_OWNER_TOKEN must contain 32 to 256 URL-safe characters.');
  }
  if (!/^[1-9][0-9]{0,4}$/.test(String(port)) || Number(port) > 65535) {
    throw new Error('SDLC_PORT must be an integer between 1 and 65535.');
  }
  return { ownerToken, port: Number(port) };
}

export function loadSettings() {
  let fd;
  try {
    fd = openSync(resolveSettings(process.env.PLUGIN_DATA), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 2048) return null;
    if (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) return null;
    return validateSettings(JSON.parse(readFileSync(fd, 'utf8')));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
