const { Queue } = require('bullmq');
const connection = require('./redis');

const executionQueue = new Queue('workflow-execution', {
  connection
});

module.exports = executionQueue;