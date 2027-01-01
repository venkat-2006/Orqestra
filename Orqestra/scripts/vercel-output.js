const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { contentSecurityPolicy } = require('./public-policy');

const source = path.resolve(__dirname, '../dist/public-site');
const destination = path.resolve(__dirname, '../dist', process.argv[2] ?? 'vercel-release');
assert.equal(path.dirname(destination), path.resolve(__dirname, '../dist'));
assert.match(path.basename(destination), /^vercel-[a-z0-9-]+$/);
const expectedOrigin = new URL(process.env.ORQESTRA_PUBLIC_ORIGIN);
assert.equal(expectedOrigin.protocol, 'https:');
assert.equal(expectedOrigin.href, expectedOrigin.origin + '/');
const home = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
assert.ok(home.includes('<link rel="canonical" href="' + expectedOrigin.href + '">'));
const openapi = JSON.parse(fs.readFileSync(path.join(source, 'openapi.json'), 'utf8'));
assert.deepEqual(openapi.servers, []);
assert.equal(openapi.info.version, require('../package.json').version);

const pages = ['playground', 'templates', 'docs', 'docs/api'];
const html = new Set(['index.html', '404.html', ...pages.map(route => route + '/index.html')]);
const files = [];
for (const entry of fs.readdirSync(source, { recursive: true, withFileTypes: true })) {
  assert.ok(entry.isFile() || entry.isDirectory(), 'Unexpected public build entry');
  if (entry.isDirectory()) continue;
  const file = path.relative(source, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
  if (file === '.nojekyll') continue;
  assert.ok(html.has(file) || ['robots.txt', 'sitemap.xml', 'openapi.json', 'license.txt', 'third-party-notices.txt'].includes(file) ||
    /^(assets\/[a-zA-Z0-9_.-]+\.(js|css|woff2)|brand\/[a-z-]+\.(png|svg))$/.test(file), 'Unexpected public file: ' + file);
  files.push(file);
}
assert.ok([...html].every(file => files.includes(file)));
const output = path.join(destination, '.vercel', 'output');
assert.equal(fs.existsSync(output), false, 'Choose a new output name to retain previous verified artifacts');
for (const file of files) {
  const target = path.join(output, 'static', file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(source, file), target);
}
const fingerprint = createHash('sha256');
for (const file of files.sort()) {
  fingerprint.update(file + '\n');
  fingerprint.update(createHash('sha256').update(fs.readFileSync(path.join(source, file))).digest());
}
fs.writeFileSync(path.join(output, 'static', '_orqestra-source.txt'), fingerprint.digest('hex') + '\n');
const config = { version: 3, routes: [
  { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
  { src: '/(.*)', headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY', 'Content-Security-Policy': contentSecurityPolicy + "; frame-ancestors 'none'",
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()' }, continue: true },
  { src: '^/$', dest: '/index.html' },
  ...pages.flatMap(route => [
    { src: '^/' + route + '$', status: 308, headers: { Location: '/' + route + '/' } },
    { src: '^/' + route + '/$', dest: '/' + route + '/index.html' }
  ]),
  { handle: 'filesystem' },
  { src: '/(.*)', status: 404, dest: '/404.html' }
] };
fs.writeFileSync(path.join(output, 'config.json'), JSON.stringify(config, null, 2) + '\n');
console.log('Prepared ' + files.length + ' public files for ' + expectedOrigin.hostname);
