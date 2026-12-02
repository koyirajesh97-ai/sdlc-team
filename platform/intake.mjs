import { ProviderFailure } from './provider.mjs';

export const LOCAL_TENANT = 'local-owner';
export const INTAKE_KIND = 'product-intake';
const LEASE_MS = 60_000;

export function startIntakeWorker(store, plan, { onError, pollMs = 1000 } = {}) {
  const shutdown = new AbortController();
  let timer;
  let active;

  async function run() {
    const task = store.claim(LOCAL_TENANT, { kind: INTAKE_KIND, leaseMs: LEASE_MS });
    if (!task) return;

    const ownershipLost = new AbortController();
    const signal = AbortSignal.any([shutdown.signal, ownershipLost.signal]);
    const heartbeat = setInterval(() => {
      try {
        if (!store.heartbeat(LOCAL_TENANT, task.id, task.leaseToken, LEASE_MS)) ownershipLost.abort();
      } catch {
        ownershipLost.abort();
        onError?.();
      }
    }, 15_000);

    try {
      let output;
      try {
        output = await plan(task.input.idea, signal);
      } catch (error) {
        if (!signal.aborted) {
          const known = error instanceof ProviderFailure;
          store.fail(LOCAL_TENANT, task.id, task.leaseToken,
            known ? error.message : 'The planner could not complete this request.',
            { retryable: known && error.retryable });
        }
        return;
      }
      if (!signal.aborted) store.complete(LOCAL_TENANT, task.id, task.leaseToken, output);
    } finally {
      clearInterval(heartbeat);
    }
  }

  function schedule(delay) {
    if (shutdown.signal.aborted) return;
    timer = setTimeout(() => {
      active = run().catch(() => onError?.()).finally(() => schedule(pollMs));
    }, delay);
  }

  schedule(0);
  return async () => {
    shutdown.abort();
    clearTimeout(timer);
    await active;
  };
}
