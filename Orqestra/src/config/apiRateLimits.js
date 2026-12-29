const minute = 60000;
const defaults = {
  IP: [120, minute],
  USER: [240, minute],
  LOGIN_IP: [5, minute],
  LOGIN_ACCOUNT: [5, minute],
  SIGNUP_IP: [5, 60 * minute],
  WORKFLOW_READ: [120, minute],
  WORKFLOW_WRITE: [30, minute],
  TRIGGER_REQUEST: [60, minute],
  TRIGGER_ADMISSION: [20, minute],
  EXECUTION_READ: [120, minute],
  HEALTH: [60, minute],
  WEB_ASSET: [180, minute]
};

function readLimit(env, name, fallback, min, max) {
  const value = env[name] ?? String(fallback);
  if (!value.length || /\D/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return Number(value);
}

function readApiRateLimits(env = process.env) {
  return Object.fromEntries(Object.entries(defaults).map(([policy, [max, window]]) => [policy, {
    max: readLimit(env, `API_RATE_${policy}_MAX`, max, 1, 100000),
    timeWindow: readLimit(env, `API_RATE_${policy}_WINDOW_MS`, window, 1000, 86400000)
  }]));
}

module.exports = { readApiRateLimits };
