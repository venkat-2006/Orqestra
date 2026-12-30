const webhookContext = (owner, workflow) => JSON.stringify(['webhook', owner, workflow]);
const bearerContext = (owner, id, origin, version) => JSON.stringify(['http-bearer', owner, id, origin, version]);

module.exports = { webhookContext, bearerContext };
