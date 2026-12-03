import { backupPlatformDatabase } from './backup.mjs';
import { databasePath } from './config.mjs';

async function main() {
  process.umask(0o077);
  const [destination] = process.argv.slice(2);
  if (process.argv.length !== 3 || !destination) {
    throw new Error('Usage: node platform/backup-platform.mjs <new-destination-file>');
  }
  await backupPlatformDatabase(databasePath, destination);
  console.log('Saved and verified the SQLite snapshot.');
}

main().catch((error) => {
  const message = error.code === 'EEXIST' ? 'The destination already exists. Choose a new file.'
    : error.code ? 'The platform database backup could not be completed.' : error.message;
  console.error(message);
  process.exitCode = 1;
});
