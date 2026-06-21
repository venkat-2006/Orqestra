const axios = require('axios');

async function httpAction(step) {
  const response = await axios({
  method: step.method || 'GET',
  url: step.url,
  data: step.body || {},
  timeout: step.timeout || 10000
});

  return {
    status: response.status,
    data: response.data
  };
}

module.exports = httpAction;