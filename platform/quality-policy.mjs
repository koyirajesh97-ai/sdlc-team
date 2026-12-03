import { constants, open } from 'node:fs/promises';

const policyLimit = 64 * 1024;

export async function loadPolicy(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    const { size } = info;
    if (!info.isFile() || size === 0 || size > policyLimit) {
      throw new Error('Invalid policy file');
    }
    const source = Buffer.alloc(size + 1);
    let total = 0;
    while (total < source.length) {
      const { bytesRead } = await file.read(source, total, source.length - total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== size) throw new Error('Policy file changed while reading');
    return JSON.parse(source.toString('utf8', 0, total));
  } finally {
    await file.close();
  }
}

