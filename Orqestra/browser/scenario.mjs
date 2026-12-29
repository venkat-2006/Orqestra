import { expect } from '@playwright/test';
import { selectOrCreate } from './session.mjs';
import { expectGraphToFit, preview } from './public-scenario.mjs';

export async function dashboardScenario(page, { origin, user, operator, createUser, name, collect = true, verifyLayout = false }) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  const failed = [];
  page.on('response',response=>{
    if(response.status()>=400) failed.push(response.status()+' '+new URL(response.url()).pathname);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/dashboard/');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await preview(page,'07-sign-in-mobile');
  await selectOrCreate(page, user, createUser);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible().catch(error=>{
    throw new Error('Dashboard sign-in did not reach Overview. HTTP failures: '+failed.join(', '),{cause:error});
  });
  await expect(page.getByText('No executions found.')).toBeVisible();
  await page.getByRole('button', { name: 'Open workspace navigation' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await preview(page,'08-workspace-overview');
  await page.getByLabel('Color theme').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await preview(page,'13-workspace-light');
  await page.getByLabel('Color theme').selectOption('dark');
  await page.getByRole('link', { name: 'Workflows', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  await preview(page,'09-workflow-management');
  await page.getByRole('link', { name: 'New workflow' }).click();
  await page.getByLabel('Workflow name').fill(name);
  await page.getByLabel('Action configuration (JSON)').fill(JSON.stringify({ message: 'Phase 8 browser smoke' }));
  await page.getByRole('button', { name: 'Apply step' }).click();
  await page.getByRole('button', { name: 'Add step' }).click();
  await page.getByLabel('Action', { exact: true }).selectOption(collect ? 'collect' : 'log');
  await page.getByLabel('Action configuration (JSON)').fill(collect ? '{}' : JSON.stringify({ message: 'Phase 8 browser smoke' }));
  await page.getByRole('checkbox', { name: 'log', exact: true }).check();
  await page.getByRole('button', { name: 'Apply step' }).click();
  await page.getByRole('button', { name: 'log log', exact: true }).click();
  await page.getByRole('checkbox', { name: 'step-2', exact: true }).check();
  await page.getByRole('button', { name: 'Apply step' }).click();
  await expect(page.getByRole('alert')).toContainText('cycle');
  await page.getByRole('checkbox', { name: 'step-2', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Apply step' }).click();
  await page.getByRole('button', { name: 'Validate workflow' }).click();
  await expect(page.getByText('The workflow definition passed validation.')).toBeVisible();
  await page.getByRole('button', { name: 'Save workflow' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('.flow-canvas .react-flow__node').first()).toBeVisible();
  await expectGraphToFit(page);
  await preview(page,'10-workflow-editor');
  await page.setViewportSize({width:768,height:940});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(769);
  await expectGraphToFit(page);
  await preview(page,'14-editor-tablet');
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.setViewportSize({width:1280,height:900});
  const workflow = Number(new URL(page.url()).hash.split('/').at(-1));
  if (verifyLayout) {
    await expectGraphToFit(page);
    const canvas = page.locator('.flow-canvas');
    const node = canvas.locator('.react-flow__node').filter({ has:page.locator('strong',{hasText:/^log$/}) });
    await canvas.scrollIntoViewIfNeeded();
    await node.hover();
    const [bounds,area] = await Promise.all([node.boundingBox(),canvas.boundingBox()]);
    await node.dragTo(canvas,{
      sourcePosition:{x:bounds.width/2,y:bounds.height/2},
      targetPosition:{x:bounds.x-area.x+bounds.width/2+14,y:bounds.y-area.y+bounds.height/2-54}
    });
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await page.getByRole('button',{name:'Save workflow'}).click();
    await expect(page.getByText('Workflow saved.')).toBeVisible();
    await page.getByRole('link',{name:'Workflows',exact:true}).first().click();
    await page.getByRole('link',{name,exact:true}).click();
    await page.getByRole('button',{name:'JSON',exact:true}).click();
    await expect(page.locator('.code-panel pre')).toContainText('editor_layout');
    await page.getByRole('button',{name:'Canvas',exact:true}).click();
  }
  await page.getByRole('button', { name: 'Export YAML' }).click();
  await expect(page.getByRole('button', { name: 'Export YAML' })).toBeEnabled();
  await page.getByRole('button', { name: 'Run saved workflow' }).click();
  await expect(page.getByRole('heading', { name: /^Execution #/ })).toBeVisible();
  const execution = Number(new URL(page.url()).hash.split('/').at(-1));
  await expect.poll(async () => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    return await page.locator('dd .status').first().textContent().catch(() => '');
  }, { timeout: 17000 }).toBe('success');
  const summary = page.locator('summary').filter({ hasText: 'step-2' });
  await summary.click();
  await expect(summary.locator('..').locator('pre')).toContainText('Phase 8 browser smoke');
  await preview(page,'11-execution-details');
  await page.getByRole('link', { name: 'Executions', exact: true }).click();
  await expect(page.getByRole('link', { name: '#' + execution, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Operations', exact: true }).click();
  await expect(page.getByText('Operator access')).toBeVisible();
  await expect(page.getByText('Service status')).toHaveCount(0);
  await page.getByLabel('Operator capability').fill(operator);
  await page.getByRole('button', { name: 'Unlock diagnostics' }).click();
  await expect(page.getByRole('heading', { name: 'Service status' })).toBeVisible();
  await expect(page.getByText('scheduler', { exact: true })).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Execution ID' }).fill(String(execution));
  await page.getByRole('button', { name: 'Inspect evidence' }).click();
  const evidence = page.getByRole('heading', { name: 'Execution #' + execution, exact: true }).locator('..').locator('pre');
  await expect(evidence).toContainText('completed');
  await expect(evidence).not.toContainText('Phase 8 browser smoke');
  await preview(page,'12-operations');
  await page.getByRole('button', { name: 'Lock diagnostics' }).click();
  await expect(page.getByRole('heading', { name: 'Service status' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  return { workflow, execution };
}
