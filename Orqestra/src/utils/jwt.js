const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config/env');
const secret = getJwtSecret();

function signToken(payload) {
  return jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: '1d' });
}

function verifyToken(token) {
  return jwt.verify(token, secret, { algorithms: ['HS256'] });
}

module.exports = { signToken, verifyToken };
