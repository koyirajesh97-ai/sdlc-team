import { chmod, link, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

export async function backupPlatformDatabase(sourcePath, destinationPath) {
  const destination = resolve(destinationPath);
  const directory = await mkdtemp(join(dirname(destination), '.sdlc-backup-'));
  const temporary = join(directory, 'snapshot.sqlite');
  let source;
  try {
    source = new DatabaseSync(sourcePath, { readOnly: true });
    source.exec('PRAGMA busy_timeout = 5000');
    await backup(source, temporary);
    await chmod(temporary, 0o600);
    const snapshot = new DatabaseSync(temporary, { readOnly: true });
    try {
      const result = snapshot.prepare('PRAGMA quick_check').all();
      if (result.length !== 1 || result[0].quick_check !== 'ok') {
        throw new Error('The snapshot failed SQLite integrity verification.');
      }
    } finally {
      snapshot.close();
    }

    // Publish only after verification. A pre-existing destination is preserved.
    await link(temporary, destination);
    return destination;
  } finally {
    source?.close();
    await rm(directory, { recursive: true, force: true });
  }
}
