const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

const windows = process.platform === 'win32';
const scripts = {
  protect: '$ErrorActionPreference="Stop"; [Console]::In.ReadLine() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString',
  recover: '$ErrorActionPreference="Stop"; $s=[Console]::In.ReadLine() | ConvertTo-SecureString; [Net.NetworkCredential]::new("",$s).Password'
};

function crypt(operation, value) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Windows PowerShell must resolve its own modules when invoked from PowerShell 7.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PSModulePath$/i.test(name)));
  const command = Buffer.from(scripts[operation], 'utf16le').toString('base64');
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
    env, input: value + '\n', encoding: 'utf8', windowsHide: true, timeout: 10000
  });
  if (result.status !== 0 || !result.stdout.trim()) throw new Error('Windows credential storage is unavailable');
  return result.stdout.trim();
}

function sessionStore(origin) {
  const root = windows && process.env.LOCALAPPDATA;
  const directory = root && path.join(root, 'Orqestra', 'sessions');
  const file = directory && path.join(directory, createHash('sha256').update(origin).digest('hex') + '.dpapi');
  return {
    async save(token) {
      if (!file) throw new Error('Persistent login requires Windows. Supply ORQESTRA_TOKEN from your secret manager');
      await fs.mkdir(directory, { recursive: true });
      const temporary = file + '.' + require('node:crypto').randomUUID() + '.tmp';
      try {
        await fs.writeFile(temporary, crypt('protect', token), { flag: 'wx' });
        await fs.rename(temporary, file);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    },
    async read() {
      if (process.env.ORQESTRA_TOKEN) return process.env.ORQESTRA_TOKEN;
      if (!file) return undefined;
      const encrypted = await fs.readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      return encrypted && crypt('recover', encrypted);
    },
    async clear() {
      if (file) await fs.rm(file, { force: true });
      return { logged_out: true, environment_token_present: Boolean(process.env.ORQESTRA_TOKEN) };
    }
  };
}

module.exports = { sessionStore };
