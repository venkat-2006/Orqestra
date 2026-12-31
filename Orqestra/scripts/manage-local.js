const { fork, spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { readFlag, readPort } = require('../src/config/env');
const { settings: oauthSettings } = require('../src/modules/auth/oauthProvider');
const alerts = require('../src/modules/execution/executionAlerts');

const roleOrder = ['worker', 'dispatcher', 'dlq', 'scheduler', 'api'];
const directory = process.env.ORQESTRA_LOCAL_STATE_DIR;
const host = '127.0.0.1';
const control = readPort('ORQESTRA_LOCAL_CONTROL_PORT', 4301);
const root = path.resolve(__dirname, '..');
const script = path.join(__dirname, 'service.js');
const args = process.execArgv.filter(arg => /^--env-file=/.test(arg));
const file = name => path.join(directory, name);
async function probe(port) {
  const socket = net.connect({ port, host });
  return new Promise(resolve => {
    const finish = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(null));
    socket.setTimeout(500, () => finish(null));
  });
}
const marker = /^supervisor-([a-f0-9-]{36})\.lock$/;
const markers = () => fs.readdirSync(directory).filter(name => marker.test(name));
function command(boot, action) {
  const socket = net.connect({ port: control, host });
  return new Promise(resolve => {
    let response = '';
    const done = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => socket.write(boot + ' ' + action + '\n'));
    socket.on('data', data => {
      response += data.toString('utf8');
      if (response.length > 4096) return done(null);
      if (!response.endsWith('\n')) return;
      try { done(JSON.parse(response)); } catch { done(null); }
    });
    socket.once('close', () => resolve(null));
    socket.once('error', () => done(null));
    socket.setTimeout(1000, () => done(null));
  });
}
async function status(action = 'status') {
  for (const name of markers()) {
    const boot = marker.exec(name)[1];
    const state = await command(boot, action);
    if (state?.boot === boot) return state;
  }
  return { state: 'stopped_or_unmanaged' };
}
function safeLocalProfile() {
  if (process.env.ORQESTRA_PROFILE !== 'production' || oauthSettings() || alerts.settings() ||
      ['API_SIGNUP_ENABLED', 'WEBHOOKS_ENABLED', 'SCHEDULER_ENABLED', 'API_TRUST_LOOPBACK_PROXY',
        'OPS_RECOVERY_ENABLED', 'ORQESTRA_HOSTED_STAGING'].some(flag => readFlag(flag, false))) {
    throw new Error('Use the locked-down local production profile with public features disabled');
  }
}
function dependencies(only) {
  const result = spawnSync(process.execPath, [...args, path.join(__dirname, 'preflight.js'),
    ...(only ? ['--dependencies-only'] : [])], { cwd: root, encoding: 'utf8', timeout: 25000, windowsHide: true });
  const resultLine = result.stdout?.trim();
  if (resultLine) console.log(resultLine);
  if (result.status !== 0) throw new Error('Authenticated dependency or migration preflight failed');
}
async function until(check, message, timeout = 45000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await pause(250);
  } while (Date.now() < deadline);
  throw new Error(message);
}
async function ready(port, route) {
  try {
    const response = await fetch('http://' + host + ':' + port + route, { signal: AbortSignal.timeout(800) });
    return response.ok;
  } catch { return false; }
}
async function wakeRedis() {
  const distro = process.env.ORQESTRA_LOCAL_REDIS_WSL_DISTRO;
  if (!distro) return;
  if (process.platform !== 'win32' || !/^[A-Za-z0-9._-]{1,64}$/.test(distro) ||
      process.env.REDIS_HOST !== host || !process.env.REDIS_PASSWORD) {
    throw new Error('WSL recovery requires a named existing distribution and authenticated loopback Redis');
  }
  const redis = readPort('REDIS_PORT', 6379);
  if (await probe(redis)) return;
  const child = spawn('wsl.exe', ['-d', distro, '--exec', '/bin/sleep', 'infinity'], {
    detached: true, windowsHide: true, stdio: 'ignore'
  });
  let unavailable = false;
  child.once('error', () => { unavailable = true; });
  child.once('exit', () => { unavailable = true; });
  child.unref();
  await until(async () => {
    if (unavailable) throw new Error('Could not wake the existing WSL distribution');
    return probe(redis);
  }, 'WSL Redis did not expose its existing loopback listener');
}
async function serve() {
  const boot = randomUUID();
  const roles = new Map();
  let state = 'starting';
  const gate = net.createServer(socket => {
    let input = '';
    socket.on('error', () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    socket.on('data', chunk => {
      input += chunk.toString('utf8');
      if (input.length > 64) return socket.destroy();
      if (!input.endsWith('\n')) return;
      if (input !== boot + ' status\n' && input !== boot + ' stop\n') return socket.destroy();
      if (input === boot + ' stop\n') void stop();
      socket.end(JSON.stringify({ boot, state, supervisor_pid: process.pid, roles: Object.fromEntries([...roles].map(
        ([name, child]) => [name, { pid: child.pid, running: child.exitCode === null && child.signalCode === null }])) }) + '\n');
    });
  });
  await new Promise((resolve, reject) => {
    gate.once('error', reject);
    gate.listen(control, host, resolve);
  });
  const ports = [readPort('PORT'), readPort('WORKER_HEALTH_PORT', 4001), readPort('SCHEDULER_HEALTH_PORT', 4002)];
  const lock = file('supervisor-' + boot + '.lock');
  gate.once('close', () => {
    try { fs.unlinkSync(lock); } catch (error) { if (error.code !== 'ENOENT') process.exitCode = 1; }
  });
  let stopping;
  async function drain() {
    state = 'stopping';
    for (const names of [['api', 'scheduler'], ['worker'], ['dispatcher', 'dlq']]) {
      const running = names.map(name => roles.get(name)).filter(child => child?.connected);
      for (const child of running) child.send('shutdown', () => {});
      while (running.some(child => child.exitCode === null && child.signalCode === null)) await pause(250);
    }
    const alive = [...roles.values()].some(child => child.exitCode === null && child.signalCode === null);
    state = alive ? 'drain_incomplete' : 'stopped';
    if (!alive) gate.close();
  }
  const stop = () => stopping ??= drain();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  try {
    const occupied = await Promise.all(ports.map(probe));
    if (new Set([control, ...ports]).size !== 4 || occupied.some(Boolean)) throw new Error('An application port is already in use');
    fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
    if (process.argv[3] === 'recover') await wakeRedis();
    dependencies(false);
    for (const role of roleOrder) {
      if (stopping) throw new Error('A service exited during startup');
      const log = fs.openSync(file(role + '.log'), 'a', 0o600);
      try {
        const child = fork(script, [role], { cwd: root, execArgv: args,
          windowsHide: true, stdio: ['ignore', log, log, 'ipc'] });
        roles.set(role, child);
        child.once('error', () => { process.exitCode = 1; void stop(); });
        child.once('exit', () => {
          if (!stopping) { process.exitCode = 1; void stop(); }
        });
      } finally { fs.closeSync(log); }
    }
    await until(async () => !stopping && (await Promise.all(ports.map((port, index) =>
      ready(port, ['/ready', '/worker-health', '/scheduler-health'][index])))).every(Boolean), 'Application readiness did not settle');
    state = 'running';
  } catch (error) {
    await stop();
    throw error;
  }
}

async function main(action) {
  if (!directory || !path.isAbsolute(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error('Set ORQESTRA_LOCAL_STATE_DIR to an existing private absolute directory');
  }
  if (process.platform !== 'win32' && (fs.statSync(directory).mode & 0o077)) throw new Error('Use a private state directory');
  if (action === 'serve') {
    safeLocalProfile();
    return serve();
  }
  if (action === 'dependencies') return dependencies(true);
  const report = ({ boot, ...publicState }) => console.log(JSON.stringify(publicState));
  if (action === 'status') return report(await status());
  if (action === 'logs') {
    for (const role of roleOrder) {
      if (!fs.existsSync(file(role + '.log'))) continue;
      const fd = fs.openSync(file(role + '.log'), 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const data = Buffer.alloc(Math.min(size, 65536));
        fs.readSync(fd, data, 0, data.length, size - data.length);
        const entries = data.toString().split('\n').flatMap(line => {
          try {
            const { time, level } = JSON.parse(line);
            if (Number.isSafeInteger(time) && [10, 20, 30, 40, 50, 60].includes(level)) return [{ role, time, level }];
          } catch { /* No unstructured content is exported. */ }
          return [];
        });
        for (const entry of entries.slice(-10)) console.log(JSON.stringify(entry));
      } finally { fs.closeSync(fd); }
    }
    return;
  }
  if (!['start', 'stop', 'restart', 'recover'].includes(action)) throw new Error('Expected start, stop, restart, recover, status, dependencies or logs');
  if (action !== 'stop') safeLocalProfile();
  const state = await status();
  if ((action === 'stop' || action === 'restart') && state.boot) {
    await status('stop');
    await until(async () => !(await probe(control)), 'Supervisor has not drained; inspect protected logs', 110000);
  }
  if (action === 'stop') return report(await status());
  if (state.boot && action !== 'restart') {
    const current = await until(async () => {
      const observed = await status();
      return observed.state === 'running' && observed;
    }, 'Existing supervisor did not become ready');
    report(current);
    return;
  }
  const out = fs.openSync(file('supervisor.log'), 'a', 0o600);
  try {
    const child = spawn(process.execPath, [...args, __filename, 'serve', action], {
      cwd: root, windowsHide: true, detached: true, stdio: ['ignore', out, out]
    });
    child.once('error', () => { process.exitCode = 1; });
    child.unref();
  } finally { fs.closeSync(out); }
  report(await until(async () => {
    const current = await status();
    return current.state === 'running' && current;
  }, 'Supervisor did not become ready; inspect protected logs', 72000));
}

main(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
