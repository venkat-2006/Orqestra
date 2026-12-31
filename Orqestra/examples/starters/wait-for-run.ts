import { OrqestraApiError, OrqestraClient } from '../../sdk/index.js';

export async function processEvent(origin: string, apiKey: string, workflowId: number, eventId: string,
  signal?: AbortSignal) {
  const client = new OrqestraClient({ origin, apiKey, timeoutMs: 5000 });
  try {
    const receipt = await client.triggerWorkflow(workflowId, { idempotencyKey: eventId, signal });
    const executed = await client.waitForExecution(receipt.execution_id, { deadlineMs: 45000, signal });
    return { execution_id: receipt.execution_id, status: executed.execution.status };
  } catch (error) {
    if (error instanceof OrqestraApiError && error.status === 429) {
      return { status: 'throttled', retry_after_seconds: error.retryAfterSeconds };
    }
    throw error;
  }
}
