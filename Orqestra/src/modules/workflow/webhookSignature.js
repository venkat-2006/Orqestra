const { createHmac, timingSafeEqual } = require('node:crypto');

const deliveryFormat = /^[A-Za-z0-9._~-]{1,128}$/;

function signature(secret, timestamp, delivery, body) {
  return createHmac('sha256', secret).update('v1\n' + timestamp + '\n' + delivery + '\n').update(body).digest();
}

function validEnvelope(timestamp, delivery, signed, now = Date.now()) {
  return typeof timestamp === 'string' && /^[0-9]{10,11}$/.test(timestamp) &&
    Math.abs(Math.floor(now / 1000) - Number(timestamp)) <= 300 &&
    typeof delivery === 'string' && deliveryFormat.test(delivery) &&
    typeof signed === 'string' && /^v1=[a-f0-9]{64}$/.test(signed);
}

function verifySignature(secret, timestamp, delivery, signed, body) {
  return timingSafeEqual(signature(secret, timestamp, delivery, body), Buffer.from(signed.slice(3), 'hex'));
}

module.exports = { validEnvelope, verifySignature, signature };
