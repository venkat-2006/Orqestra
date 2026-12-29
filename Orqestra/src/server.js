const { readPort, getJwtSecret } = require('./config/env');
const PORT = readPort('PORT');
getJwtSecret();
const logger = require('./observability/logger');
const { createApi } = require('./api');
const { onShutdown } = require('./config/shutdown');
const pool = require('./config/db');

const app = createApi();
const startup = app.listen({ port: PORT, host: '127.0.0.1' }).then(() => logger.info(`Server running on port ${PORT}`));
onShutdown(async () => {
  await startup;
  try {
    await app.close();
  } finally {
    await pool.end();
  }
});
startup.catch(() => {
  logger.error('API startup failed');
  process.exit(1);
});
