const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

function writeRuntimeTemplate(file) {
  if (!file || !path.isAbsolute(file)) throw new Error('Provide an absolute path in an existing private directory');
  const directory = fs.realpathSync(path.dirname(file));
  const app = fs.realpathSync(path.join(__dirname, '..'));
  const project = fs.existsSync(path.join(app, '../.git')) ? path.dirname(app) : app;
  const relative = path.relative(project, directory);
  if ((!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep) && relative !== '..') ||
      (process.platform !== 'win32' && (fs.statSync(directory).mode & 0o077))) {
    throw new Error('Use a private directory outside the application');
  }
  const secret = () => randomBytes(32).toString('hex');
  fs.writeFileSync(path.join(directory, path.basename(file)), [
    'ORQESTRA_PROFILE=production',
    'PORT=3001',
    'DATABASE_URL=',
    'REDIS_HOST=127.0.0.1',
    'REDIS_PORT=6380',
    'REDIS_PASSWORD=',
    'JWT_SECRET=' + secret(),
    'OPS_TOKEN=' + secret(),
    'CREDENTIAL_ENCRYPTION_KEY=' + secret(),
    'DASHBOARD_ENABLED=true',
    'API_SIGNUP_ENABLED=false',
    'SCHEDULER_ENABLED=false',
    'WEBHOOKS_ENABLED=false',
    'EXECUTION_ALERTS_ENABLED=false',
    'OPS_RECOVERY_ENABLED=false',
    'EXECUTION_DAILY_QUOTA=25',
    ''
  ].join('\n'), { mode: 0o600, flag: 'wx' });
}

if (require.main === module) {
  try {
    writeRuntimeTemplate(process.argv[2]);
    console.log('Protected template created. Set the PostgreSQL runtime URL and the Redis password.');
  } catch {
    console.error('Use a new absolute file path in a protected directory outside the application.');
    process.exitCode = 1;
  }
}

module.exports = { writeRuntimeTemplate };
