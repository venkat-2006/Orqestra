const logger = require('../observability/logger');

function onShutdown(close) {
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    Promise.resolve().then(close).catch(() => {
      logger.error('Service shutdown failed');
      process.exitCode = 1;
    }).finally(() => {
      if (process.connected) process.disconnect();
    });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  if (process.connected) process.on('message', message => {
    if (message === 'shutdown') stop();
  });
  if (process.connected) process.on('disconnect', stop);
}

module.exports = { onShutdown };
