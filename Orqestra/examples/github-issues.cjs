const { createHash, createHmac, timingSafeEqual } = require('node:crypto');

function createIssueReceiver({ client, workflowId, repositoryId, secret }) {
  if (!Number.isSafeInteger(repositoryId) || repositoryId < 1 ||
      typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new TypeError('Configure a repository and signing secret');
  return async function receive(raw, headers) {
    const signature = headers['x-hub-signature-256'];
    if (!Buffer.isBuffer(raw) || raw.length > 64 * 1024 ||
        typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(createHmac('sha256', secret).update(raw).digest(), Buffer.from(signature.slice(7), 'hex'))) {
      return { status: 401 };
    }
    let event;
    try { event = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(raw)); }
    catch { return { status: 400 }; }
    // The event name is a routing hint. Authenticate the actual repository and payload.
    if (headers['x-github-event'] !== 'issues' || event?.repository?.id !== repositoryId ||
        !['opened', 'reopened', 'closed'].includes(event.action)) return { status: 204 };
    const issue = event.issue?.number;
    if (!Number.isSafeInteger(issue) || issue < 1) return { status: 400 };
    // GitHub signs the body, not the delivery header. Bind replay protection to the signed input.
    const eventKey = 'github-issue-' + createHash('sha256').update(raw).digest('hex');
    const accepted = await client.triggerWorkflow(workflowId, { idempotencyKey: eventKey,
      inputs: { issue_number: issue, action: event.action } });
    return { status: 202, execution_id: accepted.execution_id };
  };
}

module.exports = { createIssueReceiver };
