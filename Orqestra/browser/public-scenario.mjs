import { expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import axe from 'axe-core';

export async function expectGraphToFit(page) {
  await expect.poll(() => page.locator('.flow-canvas').first().evaluate(canvas => {
    const viewport = canvas.getBoundingClientRect();
    const nodes = [...canvas.querySelectorAll('.react-flow__node')].map(node => node.getBoundingClientRect());
    if (nodes.length < 2) return false;
    const left = Math.min(...nodes.map(node => node.left));
    const right = Math.max(...nodes.map(node => node.right));
    return left >= viewport.left && right <= viewport.right && right - left > viewport.width * 0.55;
  })).toBe(true);
}

export async function preview(page, filename, fullPage = true) {
  const output = process.env.ORQESTRA_PREVIEWS;
  if (output) {
    await mkdir(output, { recursive:true });
    await page.evaluate(() => { window.scrollTo(0,0); });
    await page.screenshot({path:join(output, filename+'.png'), animations:'disabled', fullPage});
  }
}

export function collectPageErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push({
    path: new URL(page.url()).pathname + new URL(page.url()).hash,
    name: error.name,
    message: error.message,
    stack: error.stack
  }));
  return errors;
}

async function expectViewportFit(page, width, route) {
  await expect.poll(() => page.evaluate(target => innerWidth === target ? document.documentElement.scrollWidth : Infinity, width),
    { message: `${route} fits at ${width} CSS pixels` }).toBeLessThanOrEqual(width + 1).catch(async error => {
    const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')].flatMap(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.width && bounds.right > innerWidth + 1 && getComputedStyle(element).visibility === 'visible' ?
        [{ tag: element.tagName, class: element.getAttribute('class'), right: Math.round(bounds.right) }] : [];
    }).slice(0, 12));
    throw new Error(`${route} overflow at ${width}: ` + JSON.stringify(overflow), { cause: error });
  });
}

export async function publicScenario(page, origin, { clipboardPermissions = true } = {}) {
  const pageErrors = collectPageErrors(page);
  const unexpectedRequests = [];
  page.on('request', request => {
    if (/^\/(?:executions|workflows|ops|auth)(?:\/|$)/.test(new URL(request.url()).pathname)) {
      unexpectedRequests.push(request.url());
    }
  });
  await page.emulateMedia({ reducedMotion:'reduce',colorScheme:'dark' });
  await page.setViewportSize({width:1440,height:960});
  await page.goto(origin+'/');
  await expect(page.getByRole('heading',{name:'Everything in sync.'})).toBeVisible();
  await page.getByRole('button',{name:'Step failed',exact:true}).click();
  await expect(page.getByText('A failed dependency holds delivery.')).toBeVisible();
  await page.getByRole('button',{name:'Success',exact:true}).click();
  await expect(page.getByText('All branches reached the checkpoint.')).toBeVisible();
  await preview(page,'01-landing-desktop');
  for(const width of [320,375,390,430,768,1024,1280,1440,1920,2560]){
    await page.setViewportSize({width,height:900});
    await expectViewportFit(page,width,'Landing page');
  }
  await page.setViewportSize({width:390,height:844});
  await preview(page,'02-landing-mobile');
  await page.getByRole('button',{name:'Open navigation'}).click();
  await expect(page.getByRole('navigation',{name:'Product navigation'})).toBeVisible();
  await page.getByRole('link',{name:'Playground',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:'Workflow playground.'})).toBeVisible();
  const nodePicker=page.getByRole('combobox',{name:'Inspect node'});
  await nodePicker.focus();
  await nodePicker.press('ArrowDown');
  await expect(nodePicker).toHaveAttribute('aria-expanded','true');
  await nodePicker.press('End');
  await nodePicker.press('Enter');
  await expect(nodePicker).toContainText('publish-summary');
  await nodePicker.click();
  await expect(page.getByRole('option',{name:/publish-summary/})).toHaveAttribute('aria-selected','true');
  await nodePicker.press('Escape');
  await expect(nodePicker).toHaveAttribute('aria-expanded','false');
  await nodePicker.click();
  await page.getByRole('option',{name:/merge-results/}).click();
  await expect(nodePicker).toContainText('merge-results');
  await expect(page.locator('.lab-node-details')).toContainText('fetch-events');
  await expect(page.locator('.lab-node-details')).toContainText('fetch-usage');
  const scenarioPicker=page.getByRole('combobox',{name:'Scenario'});
  await scenarioPicker.click();
  await page.getByRole('option',{name:/Transient failure/}).click();
  await expect(scenarioPicker).toContainText('Transient failure');
  await scenarioPicker.click();
  await page.getByRole('option',{name:/Success/}).click();
  for(const width of [320,390,768,1024,1440]){
    await page.setViewportSize({width,height:900});
    await expectViewportFit(page,width,'Playground');
  }
  await page.setViewportSize({width:390,height:844});
  await preview(page,'03-playground-mobile');

  await page.getByRole('button',{name:'Next event',exact:true}).click();
  await expect(page.getByRole('region',{name:'Execution timeline'})).toContainText('Attempt 1 started');
  await page.getByRole('button',{name:'Reset',exact:true}).click();
  await page.getByRole('group',{name:'Execution speed'}).getByRole('button',{name:'4×',exact:true}).click();
  await page.getByRole('button',{name:'Run simulation'}).click();
  await expect(page.getByRole('region',{name:'Execution timeline'})).toContainText('Checkpoint completed');
  await page.getByRole('combobox',{name:'Workflow',exact:true}).click();
  await page.getByRole('option',{name:/Failure and retry/}).click();
  await page.getByRole('button',{name:'Run simulation'}).click();
  await expect(page.getByRole('region',{name:'Execution timeline'})).toContainText('Attempt 2 started');
  await page.getByRole('combobox',{name:'Workflow',exact:true}).click();
  await page.getByRole('option',{name:/Dependency failure/}).click();
  await page.getByRole('button',{name:'Run simulation'}).click();
  await expect(page.getByRole('region',{name:'Execution timeline'})).toContainText('Skipped after dependency failure');
  await page.setViewportSize({width:1440,height:960});
  await expectGraphToFit(page);
  await preview(page,'03-playground-desktop');
  await page.getByRole('combobox',{name:'Workflow',exact:true}).click();
  await page.getByRole('option',{name:/API idempotency/}).click();
  await page.getByRole('button',{name:'Send or repeat request'}).click();
  await page.getByRole('button',{name:'Send or repeat request'}).click();
  await expect(page.getByText(/original receipt/)).toBeVisible();
  await expect(page.getByText('Simulation · Succeeded',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Reuse key on a different workflow'}).click();
  await expect(page.getByText(/409 Conflict/)).toBeVisible();
  await page.getByRole('link',{name:'Templates',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:'Start with a template.'})).toBeVisible();
  await preview(page,'04-templates');
  await page.getByLabel('Search templates').fill('parallel');
  await expect(page.locator('.template')).toHaveCount(1);
  await page.getByRole('button',{name:'Preview'}).click();
  const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export YAML'}).click()]);
  expect(download.suggestedFilename()).toBe('parallel.yaml');
  await page.getByRole('link',{name:'Docs',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Documentation.',exact:true})).toBeVisible();
  await page.setViewportSize({width:320,height:740});
  await expectViewportFit(page,320,'Documentation');
  await page.setViewportSize({width:1440,height:960});
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox',{name:'Search documentation'}).fill('idempotency');
  await page.getByRole('navigation',{name:'Search results'}).getByRole('link',{name:'Idempotency and rate limits',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Idempotency and rate limits'})).toBeVisible();
  if (clipboardPermissions) await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin});
  await page.getByRole('button',{name:'Copy',exact:true}).click();
  if (clipboardPermissions) {
    await expect(page.getByText('Copied',{exact:true})).toBeVisible();
    expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('Idempotency-Key');
  } else {
    await expect(page.getByText(/^(Copied|Select the text to copy it)$/)).toBeVisible();
  }
  await preview(page,'05-documentation');
  await page.getByLabel('Color theme').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await page.goto(origin+'/');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await preview(page,'06-landing-light');
  await page.getByLabel('Color theme').selectOption('dark');
  expect(unexpectedRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
}

export async function auditLanding(browser,origin) {
  const context=await browser.newContext({bypassCSP:true,colorScheme:'dark'});
  try {
    const page=await context.newPage();
    await page.goto(origin+'/');
    await expect(page.getByRole('heading',{name:'Everything in sync.'})).toBeVisible();
    await page.addScriptTag({content:axe.source});
    const violations=await page.evaluate(async()=>{
      const results=await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});
      return results.violations.map(({id,nodes})=>({id,targets:nodes.map(node=>node.target)}));
    });
    expect(violations).toEqual([]);
  } finally { await context.close(); }
}
