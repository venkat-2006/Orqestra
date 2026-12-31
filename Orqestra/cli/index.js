#!/usr/bin/env node
const { Command } = require('commander');
const { randomUUID } = require('node:crypto');
const { readFile, stat } = require('node:fs/promises');
const { createInterface } = require('node:readline');
const { Writable } = require('node:stream');
const { request, originOf, idOf, SAFE_KEY, ApiError, safeText } = require('./client');
const { sessionStore } = require('./session');
const { readExpectedRevision } = require('../src/modules/workflow/workflowRevision');

function formatOf(value) {
  if (!['json', 'yaml'].includes(value)) throw new Error('Expected json or yaml');
  return value;
}

async function documentFrom(file) {
  if ((await stat(file)).size > 262144) throw new Error('Workflow document exceeds 256 KiB');
  const format = formatOf(/\.ya?ml$/i.test(file) ? 'yaml' : 'json');
  return { format, document: await readFile(file, 'utf8') };
}

async function parseFile(file) {
  const { parseWorkflow } = require('../src/portability/workflowDocument');
  const { document, format } = await documentFrom(file);
  return parseWorkflow(document, format);
}

async function readPassword() {
  const output = new Writable({ write(_chunk, _encoding, cb) { cb(); } });
  const lines = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
  if (process.stdin.isTTY) process.stderr.write('Password: ');
  try {
    return await new Promise((resolve, reject) => {
      lines.once('line', resolve);
      lines.once('close', () => reject(new Error('A password is required on standard input')));
      lines.once('SIGINT', () => reject(new Error('Login cancelled')));
    });
  } finally {
    lines.close();
    if (process.stdin.isTTY) process.stderr.write('\n');
  }
}

function output(value, json) {
  if (typeof value === 'string') process.stdout.write(value.endsWith('\n') ? value : value + '\n');
  else if (json) console.log(JSON.stringify(value, null, 2));
  else console.dir(value, { depth: null, colors: Boolean(process.stdout.isTTY), maxArrayLength: null });
}

const program = new Command();
program.name('orqestra').description('Manage Orqestra workflows and inspect executions')
  .version(require('../package.json').version)
  .option('--api <origin>', 'API origin', process.env.ORQESTRA_API_URL || 'http://127.0.0.1:3001')
  .option('--json', 'print machine-readable JSON')
  .showHelpAfterError()
  .exitOverride();

function command(parent, syntax, description, action) {
  return parent.command(syntax).description(description).action(async (...args) => {
    const { api, json } = program.opts();
    const origin = originOf(api);
    const session = sessionStore(origin);
    const context = {
      session,
      publicRequest: (route, options) => request(origin, route, options),
      async api(route, options) {
        const token = await session.read();
        if (!token) throw new ApiError(401, { error: 'Run orqestra auth login first' });
        return request(origin, route, { ...options, token });
      },
      ops(route, options) {
        if (!process.env.OPS_TOKEN) throw new ApiError(401, { error: 'Load the operator capability into OPS_TOKEN' });
        return request(origin, route, { ...options, token: process.env.OPS_TOKEN });
      }
    };
    output(await action(context, ...args), json);
  });
}

const auth = program.command('auth').description('Manage the API session');
command(auth, 'login <email>', 'Sign in using a hidden prompt or standard input', async ({ publicRequest, session }, email) => {
  const password = await readPassword();
  const { user, token } = await publicRequest('/auth/login', { method: 'POST', data: { email, password } });
  await session.save(token);
  return { user };
});
command(auth, 'logout', 'Remove the saved session for this API', ({ session }) => session.clear());
command(auth, 'status', 'Verify the active API session', ({ api }) => api('/protected'));

const apiKeys = program.command('api-key').description('Manage workflow-scoped developer API keys');
command(apiKeys, 'list', 'List key metadata', ({ api }) => api('/api-keys'));
command(apiKeys, 'create <workflow> <name>', 'Create a key and print its one-time value', ({ api }, workflow, name, options) =>
  api('/api-keys', { method: 'POST', data: { name, workflow_id: Number(idOf(workflow)),
    scopes: options.scopes.split(','), expires_in_days: Number(options.days) } }))
  .requiredOption('--scopes <scopes>', 'Comma-separated workflow:read, execution:trigger, execution:read')
  .option('--days <days>', 'Lifetime in days', '30');
command(apiKeys, 'revoke <id>', 'Revoke a developer API key', ({ api }, id) =>
  api('/api-keys/' + encodeURIComponent(id), { method: 'DELETE' }));

const webhooks = program.command('webhook').description('Manage signed private workflow webhooks');
command(webhooks, 'inspect <workflow>', 'Show webhook metadata', ({ api }, workflow) =>
  api('/workflows/' + idOf(workflow) + '/webhook'));
command(webhooks, 'rotate <workflow>', 'Create or rotate a webhook and print its one-time secret', ({ api }, workflow) =>
  api('/workflows/' + idOf(workflow) + '/webhook', { method: 'PUT' }));
command(webhooks, 'revoke <workflow>', 'Revoke webhook delivery', ({ api }, workflow) =>
  api('/workflows/' + idOf(workflow) + '/webhook', { method: 'DELETE' }));

const vault = program.command('credential').description('Manage workflow credentials');
command(vault, 'list', 'List credential metadata', ({ api }) => api('/credentials'));
command(vault, 'set <name> <origin>', 'Read a bearer value from a hidden prompt or standard input', async ({ api }, name, origin, options) =>
  api(options.id ? '/credentials/' + encodeURIComponent(options.id) : '/credentials',
    { method: options.id ? 'PUT' : 'POST', data: { name, origin, value: await readPassword() } }))
  .option('--id <id>', 'Replace this credential and increment its version');
command(vault, 'revoke <id>', 'Revoke a workflow credential', ({ api }, id) =>
  api('/credentials/' + encodeURIComponent(id), { method: 'DELETE' }));

const workflows = program.command('workflow').description('Manage workflow definitions');
command(workflows, 'list', 'List your workflows', ({ api }) => api('/workflows'));
command(workflows, 'inspect <id>', 'Show a workflow', ({ api }, id) => api('/workflows/' + idOf(id)));
command(workflows, 'revisions <id>', 'List recorded workflow revisions', ({ api }, id, options) => {
  const cursor = options.before ? '?before=' + idOf(options.before) : '';
  return api('/workflows/' + idOf(id) + '/revisions' + cursor);
}).option('--before <number>', 'return revisions older than this revision number');
command(workflows, 'revision <id> <number>', 'Show one recorded workflow revision', ({ api }, id, number) =>
  api('/workflows/' + idOf(id) + '/revisions/' + idOf(number)));
command(workflows, 'compare <id> <older> <newer>', 'Print two recorded definitions for comparison', async ({ api }, id, older, newer) => {
  const path = '/workflows/' + idOf(id) + '/revisions/';
  const [before, after] = await Promise.all([api(path + idOf(older)), api(path + idOf(newer))]);
  return { before, after };
});
command(workflows, 'restore <id> <number>', 'Restore a recorded definition as a new revision', ({ api }, id, number, options) =>
  api('/workflows/' + idOf(id) + '/revisions/' + idOf(number) + '/restore', { method: 'POST', revision: options.revision }))
  .requiredOption('--revision <token>', 'require the current revision token from workflow inspect');
for (const name of ['create', 'import', 'validate']) {
  const route = name === 'validate' ? 'validate-document' : 'import';
  command(workflows, name + ' <file>', name === 'validate' ? 'Validate a JSON or YAML file through the API' : 'Create a workflow from a JSON or YAML file',
    async ({ api }, file) => api('/workflows/' + route, { method: 'POST', data: await documentFrom(file) }));
}
command(workflows, 'check <file>', 'Validate a workflow file locally without connecting to an API', async (_, file) => {
  const spec = await parseFile(file);
  return { valid: true, steps: spec.config.steps.length };
});
command(workflows, 'diff <before> <after>', 'Compare settings and step IDs in two local workflow files', async (_, before, after) => {
  const { compareWorkflows } = require('../src/portability/workflowDocument');
  const { settings_changed, added, removed, changed } = compareWorkflows(...await Promise.all([before, after].map(parseFile)));
  return { settings_changed, added, removed, changed };
});
command(workflows, 'sync <id> <file>', 'Preview a local workflow against the saved revision, or apply a reviewed change', async ({ api }, id, file, options) => {
  const { compareWorkflows } = require('../src/portability/workflowDocument');
  const path = '/workflows/' + idOf(id);
  const desired = await parseFile(file);
  const expected = readExpectedRevision(options.revision);
  if (options.apply && !expected) throw new Error('Sync apply requires --revision from a previous preview');
  const saved = await api(path);
  if (expected && saved.revision !== expected) throw new ApiError(412, { error: 'Workflow changed. Run sync again without --apply to review the new revision.' });
  const current = { ...saved,
    ...(saved.trigger_type === 'cron' && { schedule_enabled: Boolean(saved.next_run_at) }) };
  const comparison = compareWorkflows(current, desired);
  const result = { workflow_id: saved.id, revision: saved.revision, revision_number: saved.revision_number,
    result: comparison.equivalent ? 'unchanged' : 'preview', ...comparison };
  if (!options.apply || comparison.equivalent) return result;
  if (comparison.removed.length) throw new Error('Sync cannot remove workflow steps. Review the definition and use an explicit revision-checked edit.');
  if (saved.trigger_type !== desired.trigger_type || (desired.trigger_type === 'cron' &&
      (current.schedule_enabled !== (desired.schedule_enabled !== false) || saved.cron_expression !== desired.cron_expression.trim()))) {
    throw new Error('Sync cannot change the trigger or schedule. Use an explicit revision-checked edit.');
  }
  const updated = await api(path, { method: 'PUT', data: desired, revision: expected });
  return { ...result, result: 'applied', revision: updated.revision, revision_number: updated.revision_number };
}).option('--apply', 'apply the reviewed update').option('--revision <token>', 'revision returned by the preview');
command(workflows, 'edit <id> <file>', 'Replace an owned workflow definition from a file', async ({ api }, id, file, options) => {
  const { spec } = await api('/workflows/validate-document', { method: 'POST', data: await documentFrom(file) });
  return api('/workflows/' + idOf(id), { method: 'PUT', data: spec, revision: options.revision });
}).option('--revision <revision>', 'require the revision from workflow inspect');
command(workflows, 'delete <id>', 'Delete a workflow, its definitions and execution history', ({ api }, id, options) => {
  if (!options.yes) throw new Error('Deletion requires --yes and removes execution and revision history');
  return api('/workflows/' + idOf(id), { method: 'DELETE' });
}).option('--yes', 'confirm deletion');
command(workflows, 'export <id>', 'Export a workflow document to standard output', ({ api }, id, options) =>
  api('/workflows/' + idOf(id) + '/export?format=' + formatOf(options.format), { raw: true })
).option('--format <format>', 'json or yaml', 'json');
command(workflows, 'run <id>', 'Start a manual execution with a stable idempotency key', async ({ api }, id, options) => {
  const route = '/executions/' + idOf(id) + '/trigger';
  const key = options.key || randomUUID();
  if (!SAFE_KEY.test(key)) throw new Error('Invalid idempotency key');
  let data;
  if (options.inputs) {
    const file = await documentFrom(options.inputs);
    if (file.format !== 'json' || Buffer.byteLength(file.document) > 32768) throw new Error('Use a JSON input file up to 32 KiB');
    try { data = { inputs: JSON.parse(file.document) }; }
    catch { throw new Error('Invalid JSON input file'); }
  }
  process.stderr.write('Idempotency key: ' + key + '\n');
  return api(route, { method: 'POST', key, ...(data && { data }) });
}).option('--key <key>', 'reuse this key to retry the same intended run')
  .option('--inputs <file>', 'supply a JSON object of named workflow inputs');

const executions = program.command('execution').description('Inspect workflow runs and step evidence');
command(executions, 'history', 'List your recent runs with cursor pagination', ({ api }, options) => {
  const query = new URLSearchParams();
  if (options.workflow) query.set('workflow_id', idOf(options.workflow));
  if (options.before) query.set('before', idOf(options.before));
  if (options.limit) query.set('limit', idOf(options.limit));
  for (const [name,option] of [['status','status'],['q','search'],['from','from'],['to','to']]) {
    if (options[option]) query.set(name, options[option]);
  }
  return api('/executions?' + query);
}).option('--workflow <id>', 'filter by workflow').option('--before <id>', 'page before this execution')
  .option('--limit <count>', 'page size from 1 to 50').option('--status <state>', 'filter by execution state')
  .option('--search <text>', 'match workflow name or an exact execution ID')
  .option('--from <date>', 'first start date, YYYY-MM-DD').option('--to <date>', 'last start date, YYYY-MM-DD');
command(executions, 'status <id>', 'Show execution status and persisted step results', ({ api }, id) => api('/executions/' + idOf(id)));
command(executions, 'logs <id>', 'Show the recorded step results and errors', async ({ api }, id) =>
  (await api('/executions/' + idOf(id))).steps);

command(program, 'health', 'Query dependency readiness', ({ publicRequest }) => publicRequest('/ready'));
const ops = program.command('ops').description('Read protected operations evidence using OPS_TOKEN');
command(ops, 'status', 'Inspect service and dependency status', context => context.ops('/ops/status'));
command(ops, 'metrics', 'Read Prometheus metrics', context => context.ops('/ops/metrics', { raw: true }));
command(ops, 'unresolved', 'Inspect the first page of unresolved managed executions', context => context.ops('/ops/executions'));
command(ops, 'execution <id>', 'Inspect redacted recovery evidence for an execution', (context, id) => context.ops('/ops/executions/' + idOf(id)));

program.parseAsync().catch(error => {
  if (error.exitCode !== undefined) { process.exitCode = error.exitCode ? 2 : 0; return; }
  const exit = error.status === 401 || error.status === 403 ? 3 : error.status === 404 ? 4 :
    [429, 503].includes(error.status) || error.name === 'TimeoutError' ? 5 : 1;
  process.exitCode = exit;
  console.error(typeof error.message === 'string' ? safeText(error.message) : 'Command failed');
});
