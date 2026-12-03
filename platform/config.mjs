import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const databasePath = resolve(process.env.SDLC_DATABASE
  ?? fileURLToPath(new URL('./.data/intake.sqlite', import.meta.url)));
