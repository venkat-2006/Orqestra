const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { createIssueReceiver } = require('../examples/github-issues.cjs');
const providerRequest = require('../src/engine/actions/providerRequest');

test('GitHub adapter authenticates bytes, enforces repository scope and reuses the signed event identity', async () => {
  const secret = randomBytes(32);
  const expected = [];
  const client = { async triggerWorkflow(id, options) { expected.push({ id, ...options }); return { execution_id: 9 }; } };
  const receive = createIssueReceiver({ client, workflowId: 2, repositoryId: 3, secret: secret.toString('hex') });
  const body = Buffer.from(JSON.stringify({ action: 'opened', repository: { id: 3 }, issue: { number: 41 } }));
  const github = {
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret.toString('hex')).update(body).digest('hex'),
    'x-github-event': 'issues'
  };
  assert.deepEqual(await receive(Buffer.concat([body, Buffer.from(' ')]), github), { status: 401 });
  assert.deepEqual(await receive(body, { ...github, 'x-github-event': 'push' }), { status: 204 });
  assert.deepEqual(await receive(body, { ...github, 'x-github-delivery': 'first' }), { status: 202, execution_id: 9 });
  assert.deepEqual(await receive(body, { ...github, 'x-github-delivery': 'replayed' }), { status: 202, execution_id: 9 });
  assert.equal(expected.length, 2);
  assert.deepEqual(expected[0], expected[1]);
  assert.deepEqual(expected[0].inputs, { issue_number: 41, action: 'opened' });
});

test('notification adapters require their exact provider destination and do not enable mentions or unfurls', () => {
  const request = { credential: {}, integration: 'slack-message', body: { channel:'C000000000', text:'Example' } };
  const slack = new URL('https://slack.com/api/chat.postMessage');
  assert.equal(providerRequest(request, slack, 'POST').body.unfurl_links, false);
  assert.throws(() => providerRequest(request, new URL('https://other.example.test/api/chat.postMessage'), 'POST'));
  assert.throws(() => providerRequest(request, slack, 'GET'));
  const discord = new URL('https://discord.com/api/v10/webhooks/100000000000000000');
  const notification = { ...request, integration: 'discord-webhook', body: { content:'Fixture' } };
  assert.deepEqual(providerRequest(notification, discord, 'POST').body.allowed_mentions, { parse: [] });
  assert.throws(() => providerRequest(notification, new URL(discord.href + '/secret-shaped-fixture'), 'POST'));
});
