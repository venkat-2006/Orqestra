const { createHash } = require('node:crypto');
const { HttpError } = require('../../utils/httpErrors');

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function workflowRevision(workflow) {
  return createHash('sha256').update(canonical([
    1, String(workflow.id), workflow.name, workflow.trigger_type, workflow.cron_expression,
    workflow.trigger_type === 'cron' && Boolean(workflow.next_run_at), workflow.config,
    workflow.revision_number ?? null
  ])).digest('hex');
}

function readExpectedRevision(value) {
  if (value !== undefined && (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))) {
    throw new HttpError(400, 'Invalid If-Workflow-Revision header');
  }
  return value;
}

function withRevision(workflow) {
  return { ...workflow, revision: workflowRevision(workflow) };
}

module.exports = { canonical, workflowRevision, readExpectedRevision, withRevision };
