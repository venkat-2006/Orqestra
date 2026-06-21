function getRetryDelay(attempt) {

  return Math.min(
    1000 * Math.pow(2, attempt),
    30000
  );

}

function sleep(ms) {

  return new Promise(
    resolve => setTimeout(resolve, ms)
  );

}

function shouldRetry(error) {

  return true;

}

module.exports = {
  getRetryDelay,
  sleep,
  shouldRetry
};