const fs = require('node:fs');
const path = require('node:path');
const packages = require('../notices/browser-packages.json');

const root = path.join(__dirname, '..');
const upstreamLicenses = {
  'node_modules/@ai-sdk/provider-utils': 'notices/vercel-ai-sdk.txt',
  'node_modules/@headlessui/vue': 'notices/headless-ui.txt',
  'node_modules/@scalar/schemas': 'node_modules/@scalar/api-reference/LICENSE',
  'node_modules/@scalar/workspace-store': 'node_modules/@scalar/api-reference/LICENSE',
  'node_modules/react-compiler-runtime': 'notices/react-compiler-runtime.txt'
};

function browserNotices() {
  const sections = [
    'Orqestra browser assets — third-party licenses and notices',
    'These components retain their upstream terms. The Orqestra React Flow adapter changes ResizeObserver handling.'
  ];
  for (const [directory, version] of Object.entries(packages)) {
    const base = path.resolve(root, directory);
    const metadata = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'));
    if (metadata.version !== version || !metadata.license) {
      throw new Error('Review browser notices for ' + directory);
    }
    const names = fs.readdirSync(base).filter(name =>
      /^(?:licen[cs]e|copying|notice|third[-_]party[-_]notices)(?:\.(?:txt|md))?$/i.test(name)).sort();
    const fallback = upstreamLicenses[directory];
    if (!names.some(name => /^(?:licen[cs]e|copying)/i.test(name)) && !fallback) {
      throw new Error('Missing browser license for ' + directory);
    }
    const files = names.map(name => path.join(base, name));
    if (fallback) files.push(path.join(root, fallback));
    const attribution = files.map(file => fs.readFileSync(file, 'utf8')).join('\n\n');
    sections.push(metadata.name + ' ' + version + ' — ' + metadata.license + '\n\n' + attribution);
  }
  return sections.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n';
}

module.exports = { browserNotices };
