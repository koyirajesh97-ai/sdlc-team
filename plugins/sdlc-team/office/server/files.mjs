import fs from 'node:fs';
import path from 'node:path';

// Resolve inside a trusted root and reject linked descendants. Callers use this
// for a local, owner-controlled working tree and static bundle.
export function localEntry(root, candidate, type) {
  const relative = path.relative(root, candidate);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null;
  let current = root;
  try {
    let stat = fs.lstatSync(current);
    if (!stat.isDirectory()) return null;
    for (const segment of relative.split(path.sep).filter(Boolean)) {
      current = path.join(current, segment);
      stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) return null;
    }
    if (type === 'file' && !stat.isFile()) return null;
    if (type === 'directory' && !stat.isDirectory()) return null;
    return stat;
  } catch {
    return null;
  }
}

const LOG_WINDOW_BYTES = 256 * 1024;

export function readLogWindow(root, file, state = {}) {
  if (!localEntry(root, file, 'file')) return { lines: [], state: {}, reset: !!state.identity };
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return { lines: [], state: {}, reset: !!state.identity };
    const identity = `${stat.dev}:${stat.ino}`;
    const rotated = identity !== state.identity || stat.size < state.offset;
    const previousOffset = rotated ? 0 : state.offset;
    if (!rotated && stat.size === previousOffset) return { lines: [], state, reset: false };
    const offset = Math.max(previousOffset, stat.size - LOG_WINDOW_BYTES);
    const skipped = offset > previousOffset;
    const buf = Buffer.allocUnsafe(stat.size - offset);
    const bytes = fs.readSync(fd, buf, 0, buf.length, offset);
    let data = Buffer.concat([rotated || skipped ? Buffer.alloc(0) : state.rest, buf.subarray(0, bytes)]);
    let discard = skipped || (!rotated && state.discard);
    if (discard) {
      const firstNewline = data.indexOf(10);
      if (firstNewline >= 0) {
        data = data.subarray(firstNewline + 1);
        discard = false;
      }
    }
    const lastNewline = discard ? -1 : data.lastIndexOf(10);
    let rest = discard ? Buffer.alloc(0) : data.subarray(lastNewline + 1);
    if (rest.length >= LOG_WINDOW_BYTES) {
      rest = Buffer.alloc(0);
      discard = true;
    }
    const lines = lastNewline < 0 ? [] : data.subarray(0, lastNewline).toString('utf8').split('\n');
    return { lines, state: { identity, offset: offset + bytes, rest, discard }, reset: rotated || skipped };
  } catch {
    return { lines: [], state: {}, reset: !!state.identity };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
