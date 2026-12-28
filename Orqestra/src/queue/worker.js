const { Worker } = require('bullmq');

class QueueWorker extends Worker {
  // BullMQ 5 can enter the interval wait after close has already cleared it.
  // Keep its stalled-job check and recheck shutdown before arming the timer.
  async stalledChecker() {
    while (!this.closing && !this.paused) {
      await this.checkConnectionError(() => this.moveStalledJobsToWait());
      if (this.closing || this.paused) return;

      await new Promise(resolve => {
        const timer = setTimeout(resolve, this.opts.stalledInterval);
        this.stalledCheckStopper = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }
}

module.exports = { QueueWorker };
