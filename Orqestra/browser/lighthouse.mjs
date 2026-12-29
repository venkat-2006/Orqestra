import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const output = resolve('.previews', 'lighthouse-landing.json');
await mkdir(resolve('.previews'), { recursive:true });
const server = await preview({ configFile:'web/vite.config.mjs', preview:{host:'127.0.0.1',port:0} });
try {
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/';
  await new Promise((accept,reject)=>{
    const processChild=spawn(process.execPath,[
      resolve('node_modules/lighthouse/cli/index.js'),url,
      '--only-categories=performance,accessibility,best-practices,seo',
      '--output=json','--output-path='+output,'--quiet','--chrome-flags=--headless'
    ],{env:{...process.env,CHROME_PATH:chromium.executablePath()},stdio:'inherit'});
    processChild.on('error',reject);
    processChild.on('exit',code=>code===0?accept():reject(new Error('Lighthouse exited with code '+code)));
  });
  const report=JSON.parse(await readFile(output,'utf8'));
  console.log(JSON.stringify({
    scores:Object.fromEntries(Object.entries(report.categories).map(([name,category])=>[name,Math.round(category.score*100)])),
    lcp_ms:Math.round(report.audits['largest-contentful-paint'].numericValue),
    cls:report.audits['cumulative-layout-shift'].numericValue,
    tbt_ms:Math.round(report.audits['total-blocking-time'].numericValue)
  }));
} finally {
  await new Promise((accept,reject)=>server.httpServer.close(error=>error?reject(error):accept()));
}
