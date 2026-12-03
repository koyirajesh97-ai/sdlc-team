import { ProviderFailure } from './provider.mjs';

export const LOCAL_TENANT = 'local-owner';
export const INTAKE_KIND = 'product-intake';
const LEASE_MS = 60_000;

export function startIntakeWorker(store, plan, { onError, budget, pollMs = 1000 } = {}) {
  const shutdown = new AbortController();
  let timer;
  let active;

  async function run() {
    const task = store.claim(LOCAL_TENANT, { kind: INTAKE_KIND, leaseMs: LEASE_MS });
    if (!task) return;

    if (task.checkpoint?.stage === 'plan-ready') {
      store.complete(LOCAL_TENANT, task.id, task.leaseToken, task.checkpoint.plan);
      return;
    }
    if (!store.heartbeat(LOCAL_TENANT, task.id, task.leaseToken, LEASE_MS)) return;

    const reservation = budget?.reserve(LOCAL_TENANT, task.id, task.attempt);
    if (reservation === 'exhausted' || reservation === 'duplicate') {
      const reason = reservation === 'exhausted'
        ? 'The configured intake spending allowance is exhausted.'
        : 'A provider request was already reserved for this attempt.';
      store.suspend(LOCAL_TENANT, task.id, task.leaseToken, reason);
      return;
    }

    if (!store.heartbeat(LOCAL_TENANT, task.id, task.leaseToken, LEASE_MS)) return;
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
        output = await plan(task.input.idea, signal, (usage) => {
          budget?.recordUsage(LOCAL_TENANT, task.id, task.attempt, usage);
        }, task.input.sources);
      } catch (error) {
        if (!signal.aborted) {
          const known = error instanceof ProviderFailure;
          const message = known ? error.message : 'The planner could not complete this request.';
          store.fail(LOCAL_TENANT, task.id, task.leaseToken, message, { retryable: known && error.retryable });
        }
        return;
      }
      if (!signal.aborted && store.checkpoint(LOCAL_TENANT, task.id, task.leaseToken, {
        stage: 'plan-ready', plan: output,
      })) {
        store.complete(LOCAL_TENANT, task.id, task.leaseToken, output);
      }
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
