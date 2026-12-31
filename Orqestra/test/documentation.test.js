const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');

function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(file);
    return entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
  });
}

// The repository uses fenced examples, inline Markdown links and ATX headings.
// This is a local path regression check, not a complete Markdown parser or
// an HTTP checker. Ignore fenced examples and external destinations.
function prose(source) {
  let fence;
  return source.split(/\r?\n/).filter(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
      return false;
    }
    return !fence;
  }).join('\n');
}

function anchors(source) {
  const found = new Set();
  const counts = new Map();
  for (const match of prose(source).matchAll(/^#{1,6}\s+(.+)$/gm)) {
    const slug = match[1].trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '').replace(/ /g, '-');
    const count = counts.get(slug) ?? 0;
    found.add(count ? slug + '-' + count : slug);
    counts.set(slug, count + 1);
  }
  return found;
}

test('repository Markdown links resolve to local files, directories and headings', () => {
  const files = [
    ...readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
      .map(entry => path.join(root, entry.name)),
    ...['docs', '.github', 'Orqestra/sdk', 'Orqestra/examples'].flatMap(directory => {
      const target = path.join(root, directory);
      return existsSync(target) ? markdownFiles(target) : [];
    })
  ];
  const failures = [];
  for (const file of files) {
    const source = prose(readFileSync(file, 'utf8'));
    for (const match of source.matchAll(/\]\(([^\s)]+)\)/g)) {
      const url = match[1];
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) continue;
      const [destination, fragment] = url.split('#', 2);
      const target = destination ? path.resolve(path.dirname(file), decodeURIComponent(destination)) : file;
      if (!existsSync(target)) {
        failures.push(path.relative(root, file) + ': missing ' + url);
      } else if (fragment && target.endsWith('.md') && statSync(target).isFile() &&
                 !anchors(readFileSync(target, 'utf8')).has(decodeURIComponent(fragment))) {
        failures.push(path.relative(root, file) + ': missing heading ' + url);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('the README references the current candidate and both frontend and backend paths', () => {
  const manifest = require('../package.json');
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes('`' + manifest.version + '`'), 'README release status is stale');
  assert.ok(existsSync(path.join(root, 'Orqestra/src/api.js')));
  assert.ok(existsSync(path.join(root, 'Orqestra/web/src/main.jsx')));
});
