import { OrqestraClient } from '../sdk/index.js';
import type { ExecutionDetails, RunReceipt } from '../sdk/index.js';

const client = new OrqestraClient({ origin: 'http://127.0.0.1:3001' });

export async function example(): Promise<ExecutionDetails> {
  const receipt: RunReceipt = await client.triggerWorkflow(42, {
    idempotencyKey: 'paid-order-32',
    inputs: { orderId: '32', totalCents: 995 }
  });
  return client.getExecution(receipt.execution_id);
}

// @ts-expect-error A trigger must have a replay key.
const missingKey = () => client.triggerWorkflow(42, { inputs: { totalCents: 995 } });
void missingKey;
