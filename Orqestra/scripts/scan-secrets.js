const fs = require('node:fs');
const { execFileSync, spawnSync } = require('node:child_process');

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024
});
const entries = text => text.split('\0').filter(Boolean);

const protectedPath = /(?:^|\/)(?:\.env(?:\.(?!example$).*)?|ref[12]\.txt|credentials\.json|secrets\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|logs|dumps|backups|\.secrets)(?:\/|$)|\.(?:key|pem|p12|pfx|kdbx|log|dump|pgdump|rdb|aof|backup|bak|dump\.sql|backup\.sql|sql\.gz)$/i;
const rules = [
  ['private key', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ['database dump', /^-- PostgreSQL database (?:cluster )?dump\s*$/],
  ['provider token', /\b(?:gh[pousr]_|github_pat_|sk_live_|xox[baprs]-)[A-Za-z0-9_-]{16,}\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['JWT literal', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}\b/],
  ['embedded URL credential', /\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^/\s'"`@]+:[^/\s'"`@$]+@/i],
  ['literal URL password property', /(?:\.password\b|\[\s*['"]password['"]\s*\])\s*(?:===?|!==?|=(?!=))\s*(['"`])[^'"`$\r\n]+\1/i],
  ['credential-like literal', /(?:\b|["'])(?:password|password_hash|jwt_secret|redis_password|client_secret|api_key|access_token|auth_token)["']?\s*[:=]\s*["']([^"'$\r\n]{8,})["']/i]
];

function scan(file, content, commit) {
  const location = commit ? commit.slice(0, 12) + ' ' + file : file;
  let findings = 0;
  if (protectedPath.test(file)) {
    console.log(location + ' [sensitive file path]');
    findings++;
  }
  if (content.includes('\0')) return findings;

  for (const [index, line] of content.split(/\r?\n/).entries()) {
    for (const [type, pattern] of rules) {
      const match = pattern.exec(line);
      if (!match || (match[1] && /^\^?~?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(match[1]))) continue;
      if (type === 'literal URL password property' && /\btypeof\s+[\w?.\[\]'"]*$/.test(line.slice(0, match.index))) continue;
      console.log(location + ':' + (index + 1) + ' [' + type + ']');
      findings++;
    }
    if (file.endsWith('/.env.example') || file === '.env.example') {
      const setting = /^\s*([A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)[A-Z0-9_]*)\s*=\s*(\S.*)$/i.exec(line);
      if (setting) {
        console.log(location + ':' + (index + 1) + ' [populated example credential setting]');
        findings++;
      }
    }
  }
  return findings;
}

function run(mode) {
  process.chdir(git('rev-parse', '--show-toplevel').trim());
  let found = 0;
  if (mode === 'history') {
    const seen = new Set();
    const commits = git('rev-list', '--reverse', '--topo-order', '--all').trim().split(/\r?\n/).filter(Boolean);
    for (const commit of commits) {
      for (const row of entries(git('ls-tree', '-rz', '--full-tree', commit))) {
        const separator = row.indexOf('\t');
        const [, type, blob] = row.slice(0, separator).split(' ');
        const file = row.slice(separator + 1);
        const key = blob + '\0' + file;
        if (type !== 'blob' || seen.has(key)) continue;
        seen.add(key);
        found += scan(file, git('cat-file', 'blob', blob), commit);
      }
    }
    console.log('History scanned: ' + commits.length + ' commits, ' + seen.size + ' distinct file versions.');
  } else if (mode === 'staged') {
    const paths = entries(git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'));
    for (const file of paths) found += scan(file, git('show', ':' + file));
    console.log('Staged files scanned: ' + paths.length + '.');
  } else if (mode === 'working') {
    const paths = new Set(entries(git('ls-files', '-z', '-c', '-o', '--exclude-standard')));
    let scanned = 0;
    for (const file of paths) {
      if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) continue;
      found += scan(file, fs.readFileSync(file, 'utf8'));
      scanned++;
    }
    console.log('Working files scanned: ' + scanned + '.');
  } else if (mode === 'gitleaks') {
    const result = spawnSync('gitleaks', ['git', '--staged', '--no-banner', '--redact=100', '--exit-code=10', '.'],
      { stdio: 'ignore' });
    if (result.status === 10) found++;
    else if (result.status !== 0) throw new Error('Gitleaks executable missing or scan failed');
    console.log('Gitleaks staged scan: ' + (found ? 'findings reported' : 'passed') + '.');
  } else {
    throw new Error('Unknown scan mode');
  }
  console.log('Secret scan: ' + found + ' potential finding(s). Values omitted.');
  return found ? 1 : 0;
}

try {
  process.exitCode = run(process.argv[2] || 'staged');
} catch {
  console.error('Secret scan could not complete. Use staged, working, history, or gitleaks.');
  process.exitCode = 2;
}
