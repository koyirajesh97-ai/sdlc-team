import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIntakeServer } from './server.mjs';
import { TaskStore } from './store.mjs';
import { createOpenAIPlanner } from './provider.mjs';
import { startIntakeWorker } from './intake.mjs';

async function main() {
  process.umask(0o077);
  const port = Number(process.env.SDLC_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SDLC_PORT must be an integer between 1 and 65535.');
  }
  const plan = createOpenAIPlanner({
    apiKey: process.env.OPENAI_API_KEY,
    model: process.env.SDLC_OPENAI_MODEL,
  });
  const database = resolve(process.env.SDLC_DATABASE ?? fileURLToPath(new URL('./.data/intake.sqlite', import.meta.url)));
  await mkdir(dirname(database), { recursive: true });
  const store = new TaskStore(database);
  let server;
  try {
    server = createIntakeServer({ store, ownerToken: process.env.SDLC_OWNER_TOKEN });
    await new Promise((done, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', done);
    });
  } catch (error) {
    store.close();
    throw error;
  }

  const stopWorker = startIntakeWorker(store, plan, {
    onError: () => console.error('The intake worker encountered a storage or lease error.'),
  });
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    const closed = new Promise((done) => server.close(done));
    await stopWorker();
    await closed;
    store.close();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`Product intake is listening on http://127.0.0.1:${port}/`);
}

main().catch((error) => {
  console.error(error.code ? 'The intake server could not open its local database or listener.' : error.message);
  process.exitCode = 1;
});
