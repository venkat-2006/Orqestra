const { Worker } = require('bullmq');
const connection = require('../queue/redis');

const executionModel = require('../modules/execution/execution.model');
const workflowModel = require('../modules/workflow/workflow.model');

const { executeWorkflow } = require('../engine/workflowExecutor');

const worker = new Worker(
  'workflow-execution',
  async (job) => {
    const {
      executionId,
      workflowId,
      userId
    } = job.data;

    await executionModel.markExecutionRunning(executionId);

    try {
      const workflow = await workflowModel.getWorkflowById(
        workflowId,
        userId
      );

      const results = await executeWorkflow(workflow.config);

      for (const step of results) {
        await executionModel.createExecutionStep(
          executionId,
          step
        );
      }

      await executionModel.markExecutionComplete(executionId);

    } catch (err) {
      console.error(err);
      await executionModel.markExecutionFailed(executionId);
    }
  },
  {
  connection,
  concurrency: 5
}
);

console.log('Execution worker started');