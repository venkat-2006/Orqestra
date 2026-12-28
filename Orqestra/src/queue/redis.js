const Redis = require('ioredis');
const { redisOptions } = require('./redisConfig');

const connection = new Redis({
  ...redisOptions(),
  maxRetriesPerRequest: null
});

module.exports = connection;
