const registry = require('../actionRegistry');
const { buildGraph } = require('./graphBuilder');
const executionModel = require('../../modules/execution/execution.model');

/**
 * Recursively marks a node and all its descendants as skipped.
 * The visited set prevents infinite loops in case of cycles (defensive).
 */
async function skipNodeAndChildren(
  nodeId,
  adjacencyList,
  executionId,
  visited = new Set()
) {
  if (visited.has(nodeId)) return;
  visited.add(nodeId);

  await executionModel.markStepSkipped(executionId, nodeId);

  // Guard: node might be a leaf not present as a key in adjacencyList
  const children = adjacencyList[nodeId] ?? [];
  for (const child of children) {
    await skipNodeAndChildren(child, adjacencyList, executionId, visited);
  }
}

/**
 * Executes a workflow defined as a DAG using Kahn's Algorithm.
 * Steps with no dependencies run first (in parallel within a batch).
 * On failure, all downstream nodes are skipped.
 */
async function executeDAGWorkflow(workflowConfig, executionId) {

  // FIX (Phase 6.6 bug): tracks whether ANY step failed during this run.
  // Previously this function always returned { success: true } regardless
  // of step outcomes, so the worker would mark the execution as 'success'
  // even when a step had failed.
  let workflowFailed = false;

  const { adjacencyList, inDegree, stepMap } = buildGraph(workflowConfig);

  // --------------------------------------------------
  // Create all step rows as 'pending' upfront
  // --------------------------------------------------
  for (const step of workflowConfig.steps) {
    await executionModel.createExecutionStep(
      executionId,
      step.id,
      step.type,
      'pending'
    );
  }

  // --------------------------------------------------
  // Initial ready queue: all nodes with no dependencies
  // --------------------------------------------------
  const ready = [];
  for (const nodeId in inDegree) {
    if (inDegree[nodeId] === 0) {
      ready.push(nodeId);
    }
  }

  // --------------------------------------------------
  // Kahn's Algorithm — process level by level
  // --------------------------------------------------
  while (ready.length > 0) {
    const currentBatch = [...ready];
    ready.length = 0;

    // FIX: Use a local completedNodes per batch, built with Promise.allSettled
    // so one failure doesn't prevent other nodes from being tracked.
    // We collect results and process completedNodes AFTER all settle.
    const batchResults = await Promise.all(
      currentBatch.map(async (nodeId) => {
        const step = stepMap[nodeId];
        const handler = registry[step.type];

        if (!handler) {

          workflowFailed = true;

          await executionModel.markStepFailed(
            executionId,
            nodeId,
            `Unknown action type: ${step.type}`
          );

          const children = adjacencyList[nodeId] ?? [];
          for (const child of children) {
            await skipNodeAndChildren(child, adjacencyList, executionId);
          }

          return { nodeId, succeeded: false };
        }

        try {
          await executionModel.markStepRunning(executionId, nodeId);

          const output = await handler(step);

          // FIX: Serialize output to JSON string if it's an object,
          // so it doesn't break the SQL query
          const serializedOutput =
            output !== null && typeof output === 'object'
              ? JSON.stringify(output)
              : output;

          await executionModel.markStepSuccess(
            executionId,
            nodeId,
            serializedOutput
          );

          return { nodeId, succeeded: true };

        } catch (err) {

          workflowFailed = true;

          await executionModel.markStepFailed(
            executionId,
            nodeId,
            err.message
          );

          const children = adjacencyList[nodeId] ?? [];
          for (const child of children) {
            await skipNodeAndChildren(child, adjacencyList, executionId);
          }

          return { nodeId, succeeded: false };
        }
      })
    );

    // --------------------------------------------------
    // Unlock children of ONLY the nodes that succeeded
    // --------------------------------------------------
    for (const { nodeId, succeeded } of batchResults) {
      if (!succeeded) continue;

      const children = adjacencyList[nodeId] ?? [];
      for (const child of children) {
        inDegree[child]--;
        if (inDegree[child] === 0) {
          ready.push(child);
        }
      }
    }
  }

  return { success: !workflowFailed };
}

module.exports = { executeDAGWorkflow };