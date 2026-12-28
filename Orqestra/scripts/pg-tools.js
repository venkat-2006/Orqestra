const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

function runPgTool(name, args, url) {
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.search || url.hash) {
    throw new Error('PostgreSQL tools require a plain loopback connection URL');
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PG/i.test(name)));
  Object.assign(env, {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGCONNECT_TIMEOUT: '5'
  });
  const directory = process.env.TEST_PG_BIN;
  const command = directory ? join(directory, name + (process.platform === 'win32' ? '.exe' : '')) : name;
  const result = spawnSync(command, args, { env, windowsHide: true, stdio: 'ignore', timeout: 60000 });
  if (result.status !== 0) throw new Error(name + ' did not finish successfully');
}

module.exports = { runPgTool };
