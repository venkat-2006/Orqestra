const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const net = require('node:net');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function waitFor(check, label, timeout = 15000, interval = 100) {
  const until = performance.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(interval);
  } while (performance.now() < until);
  throw new Error('Timed out: ' + label);
}

async function listen(server) {
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  return server.address().port;
}

async function proxyFor(target) {
  let online = true;
  const sockets = new Set();
  function track(socket) {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  }
  const server = net.createServer(incoming => {
    track(incoming);
    if (!online) {
      incoming.destroy();
      return;
    }
    const outgoing = net.connect(target, '127.0.0.1');
    track(outgoing);
    incoming.once('close', () => outgoing.destroy());
    outgoing.once('close', () => incoming.destroy());
    incoming.pipe(outgoing).pipe(incoming);
  });
  const port = await listen(server);
  return {
    port,
    offline() { online = false; for (const socket of sockets) socket.destroy(); },
    online() { online = true; },
    async close() {
      this.offline();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

async function allocatePorts(count) {
  const sockets = Array.from({ length: count }, () => net.createServer());
  const ports = await Promise.all(sockets.map(listen));
  await Promise.all(sockets.map(server => new Promise(resolve => server.close(resolve))));
  return ports;
}

function services(env) {
  const live = new Set();
  const exits = new Map();
  function start(entry, overrides = {}, execArgv = [], args = []) {
    const child = fork(resolve(__dirname, '../src', entry), args, {
      cwd: process.cwd(), execArgv, env: { ...env, ...overrides },
      windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    live.add(child);
    const exited = new Promise(resolve => {
      child.once('error', () => resolve({ code: -1 }));
      child.once('exit', (code, signal) => resolve({ code, signal }));
    }).finally(() => live.delete(child));
    exits.set(child, exited);
    return child;
  }
  async function stop(child, abrupt = false) {
    if (!live.has(child)) {
      assert.ok(!abrupt, 'The disposable process exited before the simulated crash');
      assert.equal((await exits.get(child)).code, 0);
      return;
    }
    // SIGTERM is handled as graceful shutdown by the Linux service, releasing
    // the job lease. Hard-stop only the fixture-owned worker for crash tests.
    if (abrupt) assert.ok(child.kill('SIGKILL'), 'Could not stop the disposable crash fixture');
    else if (child.connected) child.send('shutdown');
    const timer = setTimeout(() => child.kill('SIGKILL'), 12000);
    try {
      const result = await exits.get(child);
      if (abrupt) assert.equal(result.signal, 'SIGKILL', 'The simulated crash must bypass graceful shutdown');
      else assert.equal(result.code, 0, 'Service should stop cleanly: ' + child.spawnargs.at(-1));
    } finally {
      clearTimeout(timer);
    }
  }
  function assertRunning(...children) {
    for (const child of children) assert.ok(live.has(child), 'Service exited during rehearsal');
  }
  return { start, stop, assertRunning, close: () => Promise.all([...live].map(child => stop(child))) };
}

module.exports = { waitFor, proxyFor, allocatePorts, services };
