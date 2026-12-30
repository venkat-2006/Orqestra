import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { resolve, basename, extname } from 'node:path';
import { chromium } from 'playwright';

const baseline = process.argv[2];
if (!baseline) throw new Error('Pass the baseline dist/dashboard directory from a verified archive');
const reference = process.argv[3] === 'reference';
const route = reference ? '/docs/api/' : '/';
const roots = [resolve(baseline), resolve(reference ? 'dist/public-site' : 'dist/dashboard')];
const { version: candidate } = JSON.parse(await readFile('package.json', 'utf8'));
const release = Number(candidate.match(/-rc\.(\d+)$/)?.[1]);
if (!Number.isInteger(release) || release < 2) throw new Error('Expected a release candidate version');
const output = resolve(`.previews/rc${release}-performance${reference ? '-reference' : ''}`);
await mkdir(output,{recursive:true});
const media = new Map([['.html','text/html'],['.css','text/css'],['.js','text/javascript'],
  ['.woff2','font/woff2'],['.svg','image/svg+xml'],['.png','image/png'],['.json','application/json']]);
const staticRoute = /^\/(?:assets|brand)\/[a-zA-Z0-9._-]+$/;
let root = roots[0];
const server = createServer(async (req,res)=>{
  const pathname = new URL(req.url,'http://127.0.0.1').pathname;
  const type = pathname === route ? 'text/html' : media.get(extname(pathname));
  if (pathname !== route && pathname !== '/openapi.json' &&
      (!staticRoute.test(pathname) || !type || basename(pathname).startsWith('.'))) {
    res.writeHead(404).end();
    return;
  }
  const file = resolve(root, pathname === route ? '.' + pathname + 'index.html' : '.' + pathname);
  try {
    const info = await stat(file);
    if (!info.isFile()) {res.writeHead(404).end();return;}
    res.writeHead(200,{'content-type':type,'content-length':info.size,'cache-control':'no-store'});
    createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url = 'http://127.0.0.1:' + server.address().port + route;
const records = [[],[]];
function median(values) { return [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]; }
try {
  for (let slot=0;slot<6;slot++) {
    const version = slot%2;
    root = roots[version];
    const report = resolve(output,`rc${release-1+version}-run-${Math.floor(slot/2)+1}.json`);
    await new Promise((accept,reject)=>{
      const run=spawn(process.execPath,[resolve('node_modules/lighthouse/cli/index.js'),url,
        '--only-categories=performance,accessibility,best-practices,seo',
        '--output=json','--output-path='+report,'--save-assets','--quiet','--chrome-flags=--headless'
      ],{env:{...process.env,CHROME_PATH:chromium.executablePath()},stdio:'inherit'});
      run.on('error',reject);
      run.on('exit',code=>code===0?accept():reject(new Error('Lighthouse exited with code '+code)));
    });
    const data = JSON.parse(await readFile(report,'utf8'));
    const audits = data.audits;
    const resources = audits['network-requests'].details.items;
    const initialBytes = type => resources.filter(request => request.resourceType === type)
      .reduce((sum, resource) => sum + resource.resourceSize, 0);
    const profile = {
      performance:data.categories.performance.score*100, accessibility:data.categories.accessibility.score*100,
      bestPractices:data.categories['best-practices'].score*100, seo:data.categories.seo.score*100,
      lcp:audits['largest-contentful-paint'].numericValue, cls:audits['cumulative-layout-shift'].numericValue,
      tbt:audits['total-blocking-time'].numericValue, benchmarkIndex:data.environment.benchmarkIndex,
      jsBytes:initialBytes('Script'), cssBytes:initialBytes('Stylesheet'), fontBytes:initialBytes('Font'),
      scriptEvaluation: audits['bootup-time'].numericValue
    };
    records[version].push(profile);
    console.log(JSON.stringify({version:release-1+version,profile}));
  }
  console.log(JSON.stringify(records.map((runs,index)=>({
    version:release-1+index,median:Object.fromEntries(Object.keys(runs[0]).map(key=>[key,median(runs.map(run=>run[key]))]))
  }))));
} finally { await new Promise(resolve=>server.close(resolve)); }
