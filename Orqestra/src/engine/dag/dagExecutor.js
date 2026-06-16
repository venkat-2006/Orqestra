const registry = require('../actionRegistry');

const { buildGraph } = require('./graphBuilder');

const executionModel = require(
  '../../modules/execution/execution.model'
);

async function skipNodeAndChildren(
  nodeId,
  adjacencyList,
  executionId,
  visited = new Set()
) {
  if (visited.has(nodeId)) {
    return;
  }

  visited.add(nodeId);

  await executionModel.markStepSkipped(
    executionId,
    nodeId
  );

  for (const child of adjacencyList[nodeId]) {
    await skipNodeAndChildren(
      child,
      adjacencyList,
      executionId,
      visited
    );
  }
}

async function executeDAGWorkflow(
  workflowConfig,
  executionId
) {
  const {
    adjacencyList,
    inDegree,
    stepMap
  } = buildGraph(workflowConfig);

//   console.log('===================');
// console.log('WORKFLOW RECEIVED');
// console.log(JSON.stringify(workflowConfig, null, 2));

// console.log('ADJACENCY LIST');
// console.log(adjacencyList);

// console.log('IN DEGREE');
// console.log(inDegree);
// console.log('===================');

  /*
  --------------------------------------------------
  Create all rows as pending
  --------------------------------------------------
  */

  for (const step of workflowConfig.steps) {
    await executionModel.createExecutionStep(
      executionId,
      step.id,
      step.type,
      'pending'
    );
  }

  /*
  --------------------------------------------------
  Initial Ready Queue
  --------------------------------------------------
  */

  const ready = [];

  for (const nodeId in inDegree) {
    if (inDegree[nodeId] === 0) {
      ready.push(nodeId);
    }
  }

  /*
  --------------------------------------------------
  Kahn's Algorithm
  --------------------------------------------------
  */

  while (ready.length > 0) {

    const currentBatch = [...ready];

    ready.length = 0;

    const completedNodes = [];

    await Promise.all(
      currentBatch.map(async (nodeId) => {

        const step = stepMap[nodeId];

        const handler =
          registry[step.type];

        if (!handler) {

          await executionModel.markStepFailed(
            executionId,
            nodeId,
            `Unknown action type: ${step.type}`
          );

          for (const child of adjacencyList[nodeId]) {
            await skipNodeAndChildren(
              child,
              adjacencyList,
              executionId
            );
          }

          return;
        }

        try {

          await executionModel.markStepRunning(
            executionId,
            nodeId
          );

          const output =
            await handler(step);

          await executionModel.markStepSuccess(
            executionId,
            nodeId,
            output
          );

          completedNodes.push(nodeId);

        } catch (err) {

          await executionModel.markStepFailed(
            executionId,
            nodeId,
            err.message
          );

          for (const child of adjacencyList[nodeId]) {
            await skipNodeAndChildren(
              child,
              adjacencyList,
              executionId
            );
          }
        }
      })
    );

    /*
    --------------------------------------------------
    Unlock Children
    --------------------------------------------------
    */

    for (const nodeId of completedNodes) {

      const children =
        adjacencyList[nodeId];

      for (const child of children) {

        inDegree[child]--;

        if (inDegree[child] === 0) {
          ready.push(child);
        }
      }
    }
  }

  return {
    success: true
  };
}

module.exports = {
  executeDAGWorkflow
};