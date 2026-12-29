const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');

const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8'
}).split('\0'));
let count = 0;
for (const file of files) {
  if (/\.(?:js|mjs|cjs)$/.test(file) && existsSync(file)) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    count++;
  }
}
console.log(count + ' JavaScript files checked');
