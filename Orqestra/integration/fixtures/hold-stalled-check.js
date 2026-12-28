const { createRequire } = require('node:module');

const { Worker } = createRequire(process.argv[1])('bullmq');
const check = Worker.prototype.moveStalledJobsToWait;

Worker.prototype.moveStalledJobsToWait = async function () {
  await check.call(this);
  // Reproduce the ordering in which the Redis check completes after close.
  await new Promise(resolve => {
    this.once('closed', resolve);
    process.send('stalled-check-pending');
  });
};
