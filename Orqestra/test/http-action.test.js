const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const https = require('node:https');
const { randomBytes } = require('node:crypto');
const net = require('node:net');
const dns = require('node:dns/promises');
const { tmpdir } = require('node:os');

process.chdir(tmpdir());
process.env.HTTP_ALLOWED_ORIGINS = 'http://approved.example,https://credentialed.example,https://slack.com,https://discord.com';

test('HTTP action checks destination and transport against an isolated fixture', async t => {
  const requests = [];
  const fixture = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://approved.example/redirect-target' }).end();
    } else if (req.url === '/large') {
      res.end(Buffer.alloc(1024 * 1024 + 1));
    } else if (req.url !== '/slow') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"fixture":true}');
    }
  });
  await new Promise((resolve, reject) => {
    fixture.once('error', reject);
    fixture.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    fixture.closeAllConnections();
    return new Promise(resolve => fixture.close(resolve));
  });

  let answers = [{ address: '8.8.8.8', family: 4 }];
  let dialed = 0;
  const priorProxy = process.env.HTTP_PROXY;
  process.env.HTTP_PROXY = 'http://unused-proxy.example:8080';
  t.after(() => {
    if (priorProxy === undefined) delete process.env.HTTP_PROXY;
    else process.env.HTTP_PROXY = priorProxy;
  });

  t.mock.method(dns, 'lookup', async (hostname, options) => {
    assert.equal(hostname, 'approved.example');
    assert.equal(options.all, true);
    return answers;
  });
  t.mock.method(http.Agent.prototype, 'createConnection', function (options, callback) {
    if (options.host !== 'approved.example' || typeof options.lookup !== 'function') {
      return callback(new Error('Unexpected test endpoint or resolver'));
    }
    options.lookup(options.host, { all: true }, (err, result) => {
      if (err) return callback(err);
      assert.deepEqual(result, answers);
      dialed++;
      callback(null, net.connect({ host: '127.0.0.1', port: fixture.address().port }));
    });
  });
  const run = require('../src/engine/actions/httpAction');

  await t.test('unapproved origins, unsupported URLs, IPs, and userinfo do not dial', async () => {
    for (const url of ['http://other.example', 'https://approved.example', 'http://approved.example:81',
      'file:///fixture', 'http://127.0.0.1', 'http://[::1]', 'http://user@approved.example']) {
      await assert.rejects(run({ url }), /destination is not allowed/);
    }
    assert.equal(dialed, 0);
  });

  await t.test('checked IPv4 and IPv6 answers reach the socket with ambient proxy disabled', async () => {
    assert.deepEqual(await run({ url: 'http://approved.example/ok' }), { status: 200, data: { fixture: true } });
    answers = [{ address: '2606:4700::1111', family: 6 }];
    assert.equal((await run({ url: 'http://approved.example/ipv6' })).status, 200);
    assert.equal(dialed, 2);
  });

  await t.test('mixed and nonpublic DNS answers do not dial', async () => {
    for (const address of ['127.0.0.1', '10.0.0.8', '169.254.1.2', '100.64.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1']) {
      answers = [{ address: '8.8.8.8', family: 4 }, { address, family: net.isIP(address) }];
      await assert.rejects(run({ url: 'http://approved.example/blocked' }), /unsupported address/);
    }
    assert.equal(dialed, 2);
  });

  await t.test('Axios enforces redirect, deadline, and body limits', async () => {
    answers = [{ address: '8.8.8.8', family: 4 }];
    await assert.rejects(run({ url: 'http://approved.example/redirect' }), /status 302/);
    assert.equal(requests.includes('/redirect-target'), false);
    await assert.rejects(run({ url: 'http://approved.example/slow', timeout: 30 }), /timed out/);
    await assert.rejects(run({ url: 'http://approved.example/large' }), /HTTP request failed/);
    await assert.rejects(run({ url: 'http://approved.example/upload', method: 'POST',
      body: 'x'.repeat(1024 * 1024 + 1) }), /HTTP request failed/);
    assert.equal(requests.includes('/upload'), false);
    await assert.rejects(run({ url: 'http://approved.example', timeout: 0 }), /HTTP timeout must/);
    await assert.rejects(run({ url: 'http://approved.example', method: 'CONNECT' }), /Unsupported HTTP method/);
  });
});

test('credentialed HTTP persists only status even when an upstream reflects Authorization', async t => {
  const secret = randomBytes(24).toString('base64url');
  const fixture = http.createServer((request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + secret);
    response.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({ reflected: request.headers.authorization }));
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => fixture.close(resolve)));
  t.mock.method(https, 'request', (options, callback) => {
    assert.equal(options.hostname, 'credentialed.example');
    assert.equal(options.protocol, 'https:');
    assert.equal(typeof options.lookup, 'function');
    return http.request({ host: '127.0.0.1', port: fixture.address().port, headers: options.headers }, callback);
  });
  const run = require('../src/engine/actions/httpAction');
  const step = { url: 'https://credentialed.example/', credential: { id: 'fixture', version: 1 } };
  await assert.rejects(run(step), /HTTP credential unavailable/);
  await assert.rejects(run(step, { idempotencyKey: 'test-fixture', bearerCredential: secret }), /contract is unavailable/);
  assert.deepEqual(await run(step, { bearerCredential: secret }), { status: 200 });
});

test('Slack and Discord notification transport checks acknowledgment and redacts the result', async t => {
  const secret = randomBytes(24).toString('base64url');
  let destination;
  let acknowledged = true;
  const observed = [];
  const fixture = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    observed.push({ authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks)) });
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: acknowledged, echo: secret }));
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => fixture.close(resolve)));
  t.mock.method(https, 'request', (options, callback) => {
    destination = { host: options.hostname, path: options.path };
    return http.request({ method:options.method, host:'127.0.0.1', port:fixture.address().port,
      headers:options.headers }, callback);
  });
  const run = require('../src/engine/actions/httpAction');
  const common = { method:'POST', credential:{ id:'fixture', version:1 } };
  const slack = { ...common, integration:'slack-message', url:'https://slack.com/api/chat.postMessage',
    body:{ channel:'C000000000', text:'Fixture' } };
  assert.deepEqual(await run(slack, { bearerCredential:secret }), { status:200 });
  assert.equal(destination.host, 'slack.com');
  assert.equal(observed[0].authorization, 'Bearer ' + secret);
  assert.equal(observed[0].body.unfurl_links, false);
  acknowledged = false;
  await assert.rejects(run(slack, { bearerCredential:secret }), /did not acknowledge/);
  const discord = { ...common, integration:'discord-webhook', url:'https://discord.com/api/v10/webhooks/100000000000000000',
    body:{ content:'Fixture' } };
  assert.deepEqual(await run(discord, { bearerCredential:secret }), { status:200 });
  assert.equal(destination.host, 'discord.com');
  assert.ok(destination.path.endsWith('/' + secret + '?wait=true'));
  assert.equal(observed[2].authorization, undefined);
  assert.deepEqual(observed[2].body.allowed_mentions, { parse:[] });
});
