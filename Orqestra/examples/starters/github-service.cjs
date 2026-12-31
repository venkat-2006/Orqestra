const express = require('express');
const { OrqestraClient } = require('../../sdk');
const { createIssueReceiver } = require('../github-issues.cjs');

const { ORQESTRA_API_URL, ORQESTRA_API_KEY, ORQESTRA_WORKFLOW_ID, GITHUB_REPOSITORY_ID, GITHUB_SIGNING_SECRET } = process.env;
if (!ORQESTRA_API_KEY || !/^[1-9]\d{0,9}$/.test(ORQESTRA_WORKFLOW_ID ?? '')) {
  throw new Error('Set the workflow ID and scoped API key in the private environment');
}
const client = new OrqestraClient({ origin: ORQESTRA_API_URL ?? 'http://127.0.0.1:3001', apiKey: ORQESTRA_API_KEY });
const receive = createIssueReceiver({ client, workflowId: Number(ORQESTRA_WORKFLOW_ID),
  repositoryId: Number(GITHUB_REPOSITORY_ID), secret: GITHUB_SIGNING_SECRET });
const app = express();
app.disable('x-powered-by');
app.post('/github/issues', express.raw({ type: 'application/json', limit: '64kb', inflate: false }), async (req, res) => {
  try {
    const result = await receive(req.body, req.headers);
    if (result.status === 202) return res.status(202).json({ execution_id: result.execution_id });
    return res.sendStatus(result.status);
  } catch {
    return res.sendStatus(503);
  }
});
app.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 400));
app.listen(3101, '127.0.0.1', () => console.log('Issue fixture listening on http://127.0.0.1:3101'));
