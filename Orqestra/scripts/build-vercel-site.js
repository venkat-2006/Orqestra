const { spawnSync } = require('node:child_process');
const { setTimeout: wait } = require('node:timers/promises');

const origin = 'https://orqestra-engine.vercel.app/';
const repository = 'venkat-2006/Orqestra';
const sha = process.env.VERCEL_GIT_COMMIT_SHA;
const branch = process.env.VERCEL_GIT_COMMIT_REF;
const validSha = value => /^[a-f0-9]{40}$/.test(value ?? '');

if (process.argv.includes('--ignore')) {
  const previous = process.env.VERCEL_GIT_PREVIOUS_SHA;
  if (branch !== 'main') process.exit(0);
  if (!validSha(previous) || !validSha(sha)) process.exit(1);
  const diff = spawnSync('git', ['diff', '--quiet', previous, sha, '--', 'web', 'docs/openapi.json',
    'package.json', 'package-lock.json', 'vercel.json', 'scripts/build-vercel-site.js', 'scripts/vercel-output.js',
    '../.github/workflows/verify.yml']);
  process.exit(diff.status === 0 ? 0 : 1);
}

async function github(path) {
  const response = await fetch('https://api.github.com/repos/' + repository + path, {
    headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('GitHub verification lookup returned ' + response.status);
  return response.json();
}

async function requireCurrentMain() {
  const { object } = await github('/git/ref/heads/main');
  if (object?.sha !== sha) throw new Error('The deployment candidate is no longer main');
}

function run(executable, args) {
  const result = spawnSync(executable, args, {
    stdio: 'inherit', env: { ...process.env, ORQESTRA_PUBLIC_ORIGIN: origin }
  });
  if (result.status !== 0) throw new Error('Static output build failed');
}

async function build() {
  if (branch !== 'main' || !validSha(sha)) throw new Error('A native Git deployment from main is required');
  await requireCurrentMain();
  for (let attempt = 0; attempt < 32; attempt++) {
    const runs = await github('/actions/workflows/verify.yml/runs?branch=main&head_sha=' + sha + '&event=push&per_page=1');
    const run = runs.workflow_runs?.[0];
    if (run?.head_sha === sha && run.status === 'completed') {
      if (run.conclusion !== 'success') throw new Error('The required GitHub workflow ended with ' + run.conclusion);
      runBuild();
      await requireCurrentMain();
      return;
    }
    if (attempt === 0) console.log('Waiting for the required GitHub Actions run for this commit');
    await wait(15000);
  }
  throw new Error('The required GitHub Actions run did not finish in time');
}

function runBuild() {
  run('npm', ['run', 'web:public']);
  run(process.execPath, ['scripts/vercel-output.js']);
}

build().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
