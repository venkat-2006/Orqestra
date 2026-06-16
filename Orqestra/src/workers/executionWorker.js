const { Worker } = require('bullmq');
const connection = require('../queue/redis');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');

const {
  executeDAGWorkflow
} = require('../engine/dag/dagExecutor');

const worker = new Worker(
  'workflow-execution',
  async (job) => {

    const {
      executionId,
      workflowId,
      userId
    } = job.data;

    await executionModel.markExecutionRunning(
      executionId
    );

    try {

      const workflow =
        await workflowModel.getWorkflowById(
          workflowId,
          userId
        );

      await executeDAGWorkflow(
        workflow.config,
        executionId
      );

      await executionModel.markExecutionComplete(
        executionId
      );

    } catch (err) {

      console.error(err);

      await executionModel.markExecutionFailed(
        executionId
      );
    }
  },
  {
    connection,
    concurrency: 5
  }
);

console.log('Execution worker started');