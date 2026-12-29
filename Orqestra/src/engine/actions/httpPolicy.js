const dns = require('node:dns/promises');
const { BlockList, isIP } = require('node:net');
const ActionError = require('./ActionError');
require('../../config/env');

function parseHttpUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;

  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      isIP(url.hostname) || url.hostname.startsWith('[')) {
    return null;
  }
  return url;
}

const allowedOrigins = new Set();
for (const entry of (process.env.HTTP_ALLOWED_ORIGINS || '').split(',')) {
  if (!entry.trim()) continue;
  const url = parseHttpUrl(entry.trim());
  if (!url || url.href !== `${url.origin}/`) {
    throw new Error('HTTP_ALLOWED_ORIGINS must contain HTTP(S) origins with DNS hostnames');
  }
  allowedOrigins.add(url.origin);
}

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
]) {
  blocked.addSubnet(address, prefix);
}

const ipv6Global = new BlockList();
ipv6Global.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
]) {
  blocked.addSubnet(address, prefix, 'ipv6');
}

function isPublicAddress({ address, family }) {
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && ipv6Global.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

function allowedUrl(value) {
  const url = parseHttpUrl(value);
  if (!url || !allowedOrigins.has(url.origin)) {
    throw new ActionError('HTTP destination is not allowed');
  }
  return url;
}

function lookupPublicAddress(hostname, options, callback) {
  // Supply these exact addresses to the socket. A second lookup could resolve
  // the same name to an address that has not been checked.
  dns.lookup(hostname, { all: true }).then((addresses) => {
    const eligible = addresses.filter(({ family }) => !options.family || family === options.family);
    if (!eligible.length || !addresses.every(isPublicAddress)) {
      return callback(new ActionError('HTTP destination resolved to an unsupported address'));
    }
    if (options.all) return callback(null, eligible);
    return callback(null, eligible[0].address, eligible[0].family);
  }, () => callback(new ActionError('HTTP destination lookup failed')));
}

module.exports = { allowedUrl, lookupPublicAddress, parseHttpUrl };
