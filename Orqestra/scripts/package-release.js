const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { browserNotices } = require('./browser-notices');

const root = path.resolve(__dirname, '..');
const manifest = require('../package.json');
const lock = require('../package-lock.json');
const npmCli = process.env.npm_execpath;
const outputName = process.argv[2] ?? 'release';
if (!/^release(?:-[a-z0-9-]+)?$/.test(outputName)) throw new Error('Use a release output name');
const output = path.join(root, 'dist', outputName);
if (!npmCli) throw new Error('Use npm run release:pack');
if (lock.version !== manifest.version || lock.packages['']?.version !== manifest.version) {
  throw new Error('Release and lockfile versions differ');
}
if (manifest.license !== 'Apache-2.0' || lock.packages[''].license !== manifest.license ||
    require('../sdk/package.json').license !== manifest.license) {
  throw new Error('Release licensing metadata differs');
}
if (!fs.existsSync(path.join(root, 'dist/dashboard/dashboard/index.html'))) throw new Error('Build the frontend first');

const temporaryRoot = path.resolve(os.tmpdir());
const work = fs.mkdtempSync(path.join(temporaryRoot, 'orqestra-pack-'));
if (!/^orqestra-pack-[a-z0-9]+$/i.test(path.relative(temporaryRoot, work))) throw new Error('Unexpected staging directory');

function copy(from, to) {
  const target = path.join(work, to);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, from), target);
}

function includeTree(folder, allowed) {
  for (const item of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
    const name = path.posix.join(folder, item.name);
    if (item.name.startsWith('.') || item.isSymbolicLink()) throw new Error('Unexpected release source: ' + name);
    if (name === 'src/testGraphBuilder.js') continue;
    if (folder === 'examples/starters' && item.name === 'node_modules' && item.isDirectory()) continue;
    if (item.isDirectory()) includeTree(name, allowed);
    else if (item.isFile() && allowed(name)) copy(name, name);
    else throw new Error('Unexpected release source: ' + name);
  }
}

try {
  for (const [folder, allowed] of [
    ['src', name => /\.js$/.test(name)],
    ['cli', name => /\.js$/.test(name)],
    ['sdk', name => /\.(?:js|ts|json|md)$/.test(name)],
    ['migrations', name => /\/\d{4}_[a-z0-9_]+\.sql$/.test(name)],
    ['examples', name => /\.(?:yaml|json|cjs|ts|md)$/.test(name)],
    ['dist/dashboard', name => /^dist\/dashboard\/(?:(?:(?:dashboard|playground|docs(?:\/api)?|templates)\/)?index\.html|assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2)|brand\/(?:mark\.svg|app-icon\.svg|studies\.svg|mono-(?:light|dark)\.svg|lockup-(?:light|dark)\.svg|social\.png)|robots\.txt|sitemap\.xml)$/.test(name)]
  ]) includeTree(folder, allowed);
  copy('node_modules/@scalar/api-reference/LICENSE', 'notices/scalar-api-reference.txt');
  copy('node_modules/@scalar/api-reference/THIRD_PARTY_NOTICES', 'notices/scalar-third-party.txt');
  for (const file of ['docs/openapi.json', 'scripts/migrate.js', 'scripts/backup-local.js', 'scripts/baseline-evidence.js',
    'scripts/pg-tools.js', 'scripts/init-local-config.js', 'scripts/preflight.js', 'scripts/service.js', 'scripts/manage-local.js', 'scripts/rotate-credentials.js']) {
    copy(file, file);
  }
  for (const file of ['INSTALL.md', 'CHANGELOG.md', 'RELEASE_NOTICES.md', 'PRODUCTION.md', 'HOSTED_STAGING.md', 'INTEGRATIONS.md', 'DEPLOYMENT.sql',
    'deploy/orqestra@.service', 'deploy/Dockerfile', 'deploy/compose.yaml', 'OAUTH.md', 'STABLE_RELEASE.md',
    'QUALIFICATION.md', 'LICENSE', 'NOTICE', 'SECURITY.md', 'SUPPORT.md', 'PRIVACY.md',
    'INDEPENDENT_ONBOARDING.md']) copy('../' + file, file);
  fs.writeFileSync(path.join(work, 'THIRD_PARTY_NOTICES.txt'), browserNotices());
  copy('../INSTALL.md', 'README.md');
  copy('.env.example', '.env.example');
  for (const dependency of ['react', 'react-dom', 'scheduler', 'tailwindcss', '@xyflow/react', '@xyflow/system',
    'lucide-react', '@fontsource-variable/geist', '@fontsource-variable/geist-mono']) {
    copy('node_modules/' + dependency + '/LICENSE', 'notices/' + dependency.replace(/^@/, '').replace('/', '-') + '.txt');
  }
  copy('package-lock.json', 'npm-shrinkwrap.json');
  const runtime = { ...manifest, scripts: Object.fromEntries(Object.entries(manifest.scripts).filter(([key]) =>
    ['start', 'cli', 'dispatch', 'dlq:consume', 'migrate', 'migrate:status', 'preflight'].includes(key))) };
  delete runtime.devDependencies;
  // Keep the lock's root in sync when installing from the extracted application.
  const shrinkwrap = structuredClone(lock);
  delete shrinkwrap.packages[''].devDependencies;
  for (const [file, entry] of Object.entries(shrinkwrap.packages)) if (entry.dev) delete shrinkwrap.packages[file];
  fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify(runtime, null, 2) + '\n');
  fs.writeFileSync(path.join(work, 'npm-shrinkwrap.json'), JSON.stringify(shrinkwrap, null, 2) + '\n');
  const deps = Object.entries(shrinkwrap.packages).filter(([key]) => key).map(([key, entry]) =>
    [key.split('node_modules/').at(-1), entry.version, entry.license ?? 'see package notice'].join('\t')).sort();
  fs.writeFileSync(path.join(work, 'DEPENDENCIES.txt'), 'Package\tVersion\tDeclared license\n' + [...new Set(deps)].join('\n') + '\n');
  fs.mkdirSync(output, { recursive: true });
  const packed = JSON.parse(execFileSync(process.execPath, [
    npmCli, 'pack', '--json', '--ignore-scripts', '--pack-destination', output
  ], { cwd: work, encoding: 'utf8' }))[0];
  const names = packed.files.map(file => file.path);
  if (!['.env.example', 'dist/dashboard/index.html', 'dist/dashboard/dashboard/index.html', 'dist/dashboard/playground/index.html',
    'dist/dashboard/templates/index.html', 'dist/dashboard/docs/index.html', 'dist/dashboard/docs/api/index.html', 'dist/dashboard/brand/social.png',
    'npm-shrinkwrap.json', 'cli/index.js', 'DEPENDENCIES.txt', 'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.txt', 'SECURITY.md', 'SUPPORT.md', 'PRIVACY.md']
    .every(name => names.includes(name)) || names.some(name => /(^|\/)(?:\.env(?!\.example$)|node_modules|ref[12]\.txt|logs?)(?:\/|$)/i.test(name))) {
    throw new Error('Unexpected release inventory');
  }
  const digest = createHash('sha256').update(fs.readFileSync(path.join(output, packed.filename))).digest('hex');
  fs.writeFileSync(path.join(output, 'SHA256SUMS.txt'), digest + '  ' + packed.filename + '\n');
  console.log(packed.filename + '  ' + packed.files.length + ' files  SHA-256 ' + digest);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
