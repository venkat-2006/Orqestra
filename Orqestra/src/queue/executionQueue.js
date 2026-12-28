const { createQueueSession } = require('./queueSession');
const { MAX_JOB_ATTEMPTS, JOB_BACKOFF } = require('../reliability/failurePolicy');

const executionQueueName = 'workflow-execution';

function matchesExecution(job, execution) {
  return job?.name === 'execute-workflow' && job.id === execution.queue_job_id &&
    job.data?.executionId === execution.execution_id && job.data.workflowId === execution.workflow_id &&
    job.data.userId === execution.user_id;
}

function createExecutionPublisher(redisOptions, prefix) {
  const session = createQueueSession(redisOptions, prefix);
  return {
    async publish(intent, authorizeEnqueue = async () => true) {
      const queue = await session.queue(executionQueueName, {
        attempts: MAX_JOB_ATTEMPTS, backoff: JOB_BACKOFF, removeOnComplete: false, removeOnFail: false
      });
      const retained = await queue.getJob(intent.queue_job_id);
      if (!retained && !intent.evidence_only && await authorizeEnqueue()) {
        await queue.add('execute-workflow', {
          executionId: intent.execution_id, workflowId: intent.workflow_id, userId: intent.user_id
        }, { jobId: intent.queue_job_id });
      }
      if (!matchesExecution(await queue.getJob(intent.queue_job_id), intent)) {
        throw new Error('Execution queue evidence did not match dispatch intent');
      }
    },
    close: session.close
  };
}

module.exports = { createExecutionPublisher, executionQueueName, matchesExecution };
