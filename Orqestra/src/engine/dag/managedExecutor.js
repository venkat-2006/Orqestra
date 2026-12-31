const registry = require('../actionRegistry');
const { prepare: prepareHttp } = require('../actions/httpAction');
const ActionError = require('../actions/ActionError');
const { validateWorkflowGraph } = require('./graphValidator');
const { MAX_STEP_RETRIES, getRetryDelay, sleep, shouldRetry } = require('../../reliability/retryManager');
const store = require('../../modules/execution/checkpoint.model');
const { MAX_JOB_ATTEMPTS, ExecutionError, classifyFailure } = require('../../reliability/failurePolicy');
const { readInteger } = require('../../config/env');
const { readiness, branchSkip, validate: validateBranch } = require('../actions/branch');
const { resolveBearer } = require('../../modules/auth/workflowCredentials');

const unfinished = new Set(['pending', 'running']);
const stepParallelism = readInteger('WORKER_STEP_PARALLELISM', 16, 1, 100);

function requireValidSnapshot(snapshot) {
  if (!Array.isArray(snapshot?.steps) || !snapshot.steps.every(step =>
    typeof step?.id === 'string' && typeof step.type === 'string' &&
    (step.depends_on === undefined ||
      (Array.isArray(step.depends_on) && step.depends_on.every(id => typeof id === 'string')))
  )) throw new Error('Invalid workflow snapshot');
  validateWorkflowGraph(snapshot);
  snapshot.steps.filter(step => step.type === 'branch').forEach(validateBranch);
}

function canReplayHttp(state, policy) {
  return policy?.contractId && state.action_contract_id === policy.contractId && state.action_idempotency_key &&
    state.action_replay_until.getTime() > Date.now() + 30000;
}

async function runStep(claim, step, checkpoint, dependencyOutputs, assertHealthy) {
  const external = step.type === 'http';
  const handler = registry.getAction(step.type);

  async function save(status, fields) {
    assertHealthy();
    await store.recordStep(claim, step.id, status, fields);
    return { status, output: fields?.output ?? null };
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

    let bearerCredential;
    if (external && step.credential) {
      try {
        bearerCredential = await resolveBearer(claim.user_id, step.credential, policy.url.origin);
      } catch (error) {
        if (!(error instanceof ActionError)) throw error;
        return save('failed', { message: 'HTTP credential unavailable' });
      }
    }
    assertHealthy();
    state = await store.startAction(claim, step.id, policy?.contractId);
    if (!state) return external ? uncertain() : save('failed', { message: 'Step retry budget exhausted' });
    assertHealthy();
    if (state.action_idempotency_key && !canReplayHttp(state, policy)) return uncertain();

    let output;
    try {
      output = await handler(step, step.type === 'workflow-inputs' ? { acceptedInputs: claim.workflow_snapshot.accepted_inputs } :
        { idempotencyKey: state.action_idempotency_key, dependencyOutputs, bearerCredential });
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
    if (output !== undefined && Buffer.byteLength(JSON.stringify(output)) > 1024 * 1024) {
      return save('failed', { message: 'Step output exceeds 1 MiB' });
    }
    return save('success', { output });
  }
}

async function acquireDelivery(job) {
  if (![job.data?.executionId, job.data?.workflowId, job.data?.userId]
    .every(id => Number.isInteger(id) && id > 0 && id <= 2147483647)) {
    throw new ExecutionError('invalid_execution', 'invalid');
  }
  const deadline = performance.now() + 31000;
  const queueEvidence = { attemptsMade: job.attemptsMade, attemptsStarted: job.attemptsStarted };
  for (;;) {
    const claim = await store.claimExecution(job.data, job.id);
    if (claim) return { claim: { ...claim, queueEvidence } };
    const row = await store.inspectDelivery(job.data, job.id, queueEvidence);
    if (!row) throw new ExecutionError('invalid_execution', 'invalid');
    if (row.status === 'success' || row.status === 'failed') {
      return { outcome: { success: row.status === 'success', failureCode: row.failure_code } };
    }
    if (row.status === 'running' && row.wait_ms === null) {
      throw new ExecutionError('invalid_execution', 'invalid');
    }
    const timeLeft = deadline - performance.now();
    if (timeLeft <= 0) throw new ExecutionError('execution_claim_busy', 'retry');
    await sleep(Math.min(Math.max(Number(row.wait_ms) + 5, 25), timeLeft));
  }
}

async function executeManagedJob(job, { finalDelivery = false } = {}) {
  const { claim, outcome } = await acquireDelivery(job);
  if (outcome) return outcome;

  let heartbeat;
  let unhealthy;
  const timer = setInterval(() => {
    if (heartbeat || unhealthy) return;
    heartbeat = store.renewClaim(claim).catch(error => {
      unhealthy = classifyFailure(error);
    }).finally(() => {
      heartbeat = null;
    });
  }, 10000);
  function assertHealthy() {
    if (unhealthy) throw unhealthy;
  }

  try {
    const stored = claim.workflow_snapshot;
    // Older definitions allowed arbitrary action properties. Interpret new control
    // and credential fields only on snapshots issued by the matching dispatcher.
    const feature = stored?.execution_features;
    const snapshot = feature !== 2 && Array.isArray(stored?.steps) ?
      { ...stored, steps: stored.steps.map(step => {
        if (!step || typeof step !== 'object') return step;
        if (feature === 1) {
          const { integration: _integration, ...previous } = step;
          return previous;
        }
        const { when: _when, join: _join, credential: _credential, integration: _integration, ...legacy } = step;
        return legacy;
      }) } : stored;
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
        const state = readiness(step, checkpoints);
        if (state === 'failed' || state === 'unselected') {
          const output = state === 'unselected' ? branchSkip : null;
          await store.recordStep(claim, step.id, 'skipped', {
            output, message: state === 'unselected' ? 'Branch path was not selected' : 'Dependency did not succeed'
          });
          Object.assign(checkpoints.get(step.id), { status: 'skipped', output });
          remaining.delete(step.id);
        } else if (state === 'ready') {
          ready.push(step);
        }
      }

      if (!ready.length) {
        if (remaining.size === before) throw new Error('Execution has unresolved dependencies');
        continue;
      }
      const results = await Promise.allSettled(ready.slice(0, stepParallelism).map(async step => {
        const checkpoint = checkpoints.get(step.id);
        const dependencyOutputs = Object.fromEntries(
          (step.depends_on || []).filter(id => checkpoints.get(id).status === 'success')
            .map(id => [id, checkpoints.get(id).output])
        );
        Object.assign(checkpoint, await runStep(claim, step, checkpoint, dependencyOutputs, assertHealthy));
        remaining.delete(step.id);
      }));
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected) throw rejected.reason;
    }

    assertHealthy();
    return await store.finishExecution(claim, steps.length);
  } catch (error) {
    const failure = classifyFailure(error);
    if (failure.kind !== 'fencing') {
      // Finalization may have committed or PostgreSQL may still be unavailable.
      // Keep the original classification for BullMQ and never write without the fence.
      await store.recordAttemptFailure(claim, failure, finalDelivery).catch(() => {});
    }
    if (failure.kind === 'retry' && claim.attempts_started >= MAX_JOB_ATTEMPTS) {
      throw new ExecutionError('infrastructure_retry_exhausted', 'exhausted', { cause: failure });
    }
    throw failure;
  } finally {
    clearInterval(timer);
    await heartbeat;
  }
}

module.exports = { executeManagedJob };
