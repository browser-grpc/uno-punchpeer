import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { startSite } from '../tools/serve.mjs';
const server = await startSite(0,'127.0.0.1');
const browser = await chromium.launch({headless:true});
const page = await browser.newPage({viewport:{width:1024,height:900}});
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',msg=>{if(msg.type()==='error') console.error('[app]',msg.text());});
try {
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
  // Skia WASM exposes the semantic accessibility DOM only on request.
  // Use the documented accessibility activation control, not test-only app code.
  const enable = page.locator('#uno-enable-accessibility');
  await enable.waitFor({state:'attached',timeout:120000});
  await enable.evaluate(el => el.click());
  await page.getByRole('button',{name:'Add finding',exact:true}).waitFor({state:'attached',timeout:15000});
  const boxes=page.getByRole('textbox');
  assert.equal(await boxes.count(),2,'expected two text inputs');
  await boxes.nth(0).fill('Loose handrail');
  await boxes.nth(1).fill('Level 2 stairwell');
  await page.getByRole('button',{name:'Add finding',exact:true}).press('Enter');
  await page.getByRole('button',{name:'Resolve',exact:true}).waitFor({timeout:15000});
  await page.getByText('Loose handrail',{exact:true}).waitFor({state:'attached',timeout:15000});
  await page.getByText('Level 2 stairwell • Open',{exact:true}).waitFor({state:'attached',timeout:15000});
  await page.getByRole('button',{name:'Resolve',exact:true}).press('Enter');
  await page.getByRole('button',{name:'Reopen',exact:true}).waitFor({timeout:15000});
  await page.getByText('Level 2 stairwell • Resolved',{exact:true}).waitFor({state:'attached',timeout:15000});
  await page.getByRole('button',{name:'Reopen',exact:true}).press('Enter');
  await page.getByRole('button',{name:'Resolve',exact:true}).waitFor({timeout:15000});
  await page.getByText('Level 2 stairwell • Open',{exact:true}).waitFor({state:'attached',timeout:15000});
  assert.deepEqual(errors,[]);
  console.log('PASS: Uno WebAssembly UI, add finding and resolve/reopen flow.');
} catch(e) {
  console.error('Visible HTML summary:', (await page.locator('body').ariaSnapshot()).slice(0,5000));
  console.error('Page errors:',errors);
  await page.screenshot({path:'/tmp/punchpeer-ui-failure.png'}).catch(()=>{});
  throw e;
} finally {await browser.close();await new Promise(r=>server.close(r));}
