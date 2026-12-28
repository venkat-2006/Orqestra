const registry = require('../actionRegistry');
const { prepare: prepareHttp } = require('../actions/httpAction');
const ActionError = require('../actions/ActionError');
const { validateWorkflowGraph } = require('./graphValidator');
const { MAX_STEP_RETRIES, getRetryDelay, sleep, shouldRetry } = require('../../reliability/retryManager');
const store = require('../../modules/execution/checkpoint.model');

const unfinished = new Set(['pending', 'running']);

function requireValidSnapshot(snapshot) {
  if (!Array.isArray(snapshot?.steps) || !snapshot.steps.every(step =>
    typeof step?.id === 'string' && typeof step.type === 'string' &&
    (step.depends_on === undefined ||
      (Array.isArray(step.depends_on) && step.depends_on.every(id => typeof id === 'string')))
  )) throw new Error('Invalid workflow snapshot');
  validateWorkflowGraph(snapshot);
}

function canReplayHttp(state, policy) {
  return policy?.idempotent && state.action_idempotency_key &&
    state.action_replay_until.getTime() > Date.now() + 30000;
}

async function runStep(claim, step, checkpoint, assertHealthy) {
  const external = step.type === 'http';
  const handler = Object.hasOwn(registry, step.type) ? registry[step.type] : undefined;

  async function save(status, fields) {
    assertHealthy();
    await store.recordStep(claim, step.id, status, fields);
    return status;
  }
  const uncertain = () => save('uncertain', { message: 'External action outcome requires review' });

  let policy;
  if (external) {
    try {
      policy = prepareHttp(step);
    } catch (error) {
      if (checkpoint.action_started_at) return uncertain();
      return save('failed', { message: error instanceof ActionError ? error.message : 'Invalid HTTP action' });
    }
  }
  if (!handler) return save('failed', { message: 'Unknown action type' });

  let state = checkpoint;
  for (;;) {
    if (external && state.action_started_at && !canReplayHttp(state, policy)) {
      return uncertain();
    }
    if (state.retry_count >= MAX_STEP_RETRIES) {
      return external ? uncertain() : save('failed', { message: 'Step retry budget exhausted' });
    }

    assertHealthy();
    state = await store.startAction(claim, step.id, Boolean(policy?.idempotent));
    if (!state) return external ? uncertain() : save('failed', { message: 'Step retry budget exhausted' });
    assertHealthy();
    if (state.action_idempotency_key && !canReplayHttp(state, policy)) return uncertain();

    let output;
    try {
      output = await handler(step, { idempotencyKey: state.action_idempotency_key });
    } catch (error) {
      if (external && (!canReplayHttp(state, policy) || state.retry_count >= MAX_STEP_RETRIES || !shouldRetry(error))) {
        return uncertain();
      }
      if (state.retry_count >= MAX_STEP_RETRIES || !shouldRetry(error)) {
        return save('failed', { message: 'Step execution failed' });
      }
      await save('pending');
      await sleep(getRetryDelay(state.retry_count));
      continue;
    }
    return save('success', { output });
  }
}

async function executeManagedJob(job) {
  const claim = await store.claimExecution(job.data, job.id);
  if (!claim) throw new store.LostClaimError();

  let heartbeat;
  let unhealthy;
  const timer = setInterval(() => {
    if (heartbeat || unhealthy) return;
    heartbeat = store.renewClaim(claim).catch(() => {
      unhealthy = new store.LostClaimError();
    }).finally(() => {
      heartbeat = null;
    });
  }, 10000);
  function assertHealthy() {
    if (unhealthy) throw unhealthy;
  }

  try {
    const snapshot = claim.workflow_snapshot;
    try {
      requireValidSnapshot(snapshot);
    } catch {
      return await store.finishExecution(claim, 0, true);
    }

    const steps = snapshot.steps;
    const checkpoints = await store.loadCheckpoints(claim, steps);
    const remaining = new Map(steps.filter(step => unfinished.has(checkpoints.get(step.id).status))
      .map(step => [step.id, step]));

    while (remaining.size) {
      assertHealthy();
      const before = remaining.size;
      const ready = [];
      for (const step of remaining.values()) {
        const dependencies = (step.depends_on || []).map(id => checkpoints.get(id).status);
        if (dependencies.some(status => ['failed', 'skipped', 'uncertain'].includes(status))) {
          await store.recordStep(claim, step.id, 'skipped', { message: 'Dependency did not succeed' });
          checkpoints.get(step.id).status = 'skipped';
          remaining.delete(step.id);
        } else if (dependencies.every(status => status === 'success')) {
          ready.push(step);
        }
      }

      if (!ready.length) {
        if (remaining.size === before) throw new Error('Execution has unresolved dependencies');
        continue;
      }
      const results = await Promise.allSettled(ready.map(async step => {
        const checkpoint = checkpoints.get(step.id);
        checkpoint.status = await runStep(claim, step, checkpoint, assertHealthy);
        remaining.delete(step.id);
      }));
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected) throw rejected.reason;
    }

    assertHealthy();
    return await store.finishExecution(claim, steps.length);
  } finally {
    clearInterval(timer);
    await heartbeat;
  }
}

module.exports = { executeManagedJob };
