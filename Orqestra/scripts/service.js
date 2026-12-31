const { fork } = require('node:child_process');
const path = require('node:path');

const roles = Object.freeze({
  api: 'server.js',
  worker: 'workers/executionWorker.js',
  dispatcher: 'queue/outboxDispatcher.js',
  dlq: 'deadletter/dlqWorker.js',
  scheduler: 'scheduler/schedulerService.js'
});
const role = process.argv[2];
if (!Object.hasOwn(roles, role)) {
  console.error('Expected one service role: ' + Object.keys(roles).join(', '));
  process.exitCode = 2;
} else {
  const child = fork(path.join(__dirname, '../src', roles[role]), [], { stdio: 'inherit' });
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    if (child.connected) child.send('shutdown', () => {});
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  if (process.connected) process.on('message', message => {
    if (message === 'shutdown') stop();
  });
  if (process.connected) process.on('disconnect', stop);
  const disconnect = () => { if (process.connected) process.disconnect(); };
  child.once('error', () => {
    console.error('Service failed to launch');
    process.exitCode = 1;
    disconnect();
  });
  child.once('exit', (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
    disconnect();
  });
}
