const { OrqestraClient, OrqestraApiError } = require('../../sdk');

async function main() {
  const [workflowId, eventId] = process.argv.slice(2);
  if (!workflowId || !eventId) throw new TypeError('Pass a workflow ID and a stable application event ID');
  if (!process.env.ORQESTRA_API_KEY) throw new Error('Set ORQESTRA_API_KEY in the private environment');
  const client = new OrqestraClient({ origin: process.env.ORQESTRA_API_URL ?? 'http://127.0.0.1:3001',
    apiKey: process.env.ORQESTRA_API_KEY });
  const { execution_id } = await client.triggerWorkflow(workflowId, { idempotencyKey: eventId });
  console.log(JSON.stringify({ execution_id, status: 'accepted' }));
  const result = await client.waitForExecution(execution_id);
  console.log(JSON.stringify({ execution_id, status: result.execution.status,
    steps: result.steps.map(({ step_id, status, retry_count }) => ({ step_id, status, retry_count })) }));
  if (result.execution.status === 'failed') process.exitCode = 2;
}

main().catch(error => {
  console.error(error instanceof OrqestraApiError ? error.message :
    'Run unavailable. Check configuration and retry the original event using the same key.');
  process.exitCode = 1;
});
