import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { startSite } from '../tools/serve.mjs';
import { startNativeBridge } from '../tools/peer-bridge.mjs';
const bridge=await startNativeBridge();
const server=await startSite(0,'127.0.0.1',bridge.handler);
const browser=await chromium.launch({headless:true});
const url=`http://127.0.0.1:${server.address().port}/`;
const errors=[];
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const text=(page,value)=>page.getByText(value,{exact:true});
async function enabled(page,name){
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){if(await button(page,name).isEnabled().catch(()=>false))return;await new Promise(r=>setTimeout(r,200));}
  throw Error('Button did not become enabled: '+name);
}
async function open(mobile=false){
  const ctx=await browser.newContext();
  const page=await ctx.newPage({viewport:mobile?{width:390,height:844}:{width:1024,height:900}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const enable=page.locator('#uno-enable-accessibility');
  await enable.waitFor({state:'attached',timeout:120000});
  await enable.evaluate(el=>el.click());
  await button(page,'Connect review peer').waitFor({state:'attached',timeout:15000});
  return {page,ctx};
}
async function connectPage(page){
  await button(page,'Connect review peer').press('Enter');
  await enabled(page,'Disconnect');
}
async function add(page,title,location){
  await page.getByRole('textbox',{name:'What needs attention?'}).fill(title);
  await page.getByRole('textbox',{name:'Where?'}).fill(location);
  await button(page,'Add finding').press('Enter');
  await text(page,title).waitFor({state:'attached',timeout:15000});
}
try{
  const a=await open(),b=await open(true);
  await connectPage(a.page);await connectPage(b.page);
  // A real PNG is chosen through the browser file picker. Synthetic fixture only.
  const png=await a.page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=240;
    const c=canvas.getContext('2d');c.fillStyle='#d8d2c4';c.fillRect(0,0,320,240);
    c.fillStyle='#57656a';c.fillRect(22,48,276,18);c.fillRect(70,66,14,145);c.fillRect(230,66,14,145);
    c.strokeStyle='#8b3e32';c.lineWidth=3;c.beginPath();c.moveTo(235,145);c.lineTo(257,155);c.stroke();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const chooserPromise=a.page.waitForEvent('filechooser',{timeout:15000});
  await button(a.page,'Add photo').press('Enter');
  const chooser=await chooserPromise;
  await chooser.setFiles({name:'synthetic-site.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await button(a.page,'Mark center').waitFor({timeout:15000});
  await button(a.page,'Mark center').press('Enter');
  await add(a.page,'Loose handrail','Level 2');
  await text(b.page,'Loose handrail').waitFor({state:'attached',timeout:20000});
  await text(b.page,'Photo evidence • marked defect').waitFor({state:'attached',timeout:20000});
  await button(b.page,'Resolve').press('Enter');
  await text(a.page,'Level 2 • Resolved').waitFor({state:'attached',timeout:20000});
  await b.page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:120000});
  await b.page.waitForFunction(async()=>!!(await caches.match('/punchpeer-bridge.mjs')),null,{timeout:120000});
  await button(b.page,'Disconnect').press('Enter');
  await enabled(b.page,'Connect review peer');
  // Go genuinely offline, reload the cached application, and create a durable draft.
  await b.ctx.setOffline(true);
  await b.page.reload({waitUntil:'domcontentloaded'});
  await b.page.locator('#uno-enable-accessibility').waitFor({state:'attached',timeout:120000});
  await b.page.locator('#uno-enable-accessibility').evaluate(el=>el.click());
  await text(b.page,'Loose handrail').waitFor({state:'attached',timeout:30000});
  await text(b.page,'Photo evidence • marked defect').waitFor({state:'attached',timeout:15000});
  await add(b.page,'Unmarked panel','Electrical room');
  // Reload once again while still offline: IndexedDB must preserve the draft.
  await b.page.reload({waitUntil:'domcontentloaded'});
  await b.page.locator('#uno-enable-accessibility').waitFor({state:'attached',timeout:120000});
  await b.page.locator('#uno-enable-accessibility').evaluate(el=>el.click());
  await text(b.page,'Unmarked panel').waitFor({state:'attached',timeout:30000});
  assert.equal(await text(a.page,'Unmarked panel').count(),0,'offline draft must remain local');
  await b.ctx.setOffline(false);
  await connectPage(b.page);
  await text(a.page,'Unmarked panel').waitFor({state:'attached',timeout:20000});
  assert.equal(bridge.counters.dataChannels,3,'two initial peer channels plus one reconnect');
  assert(bridge.counters.incomingFrames>0&&bridge.counters.outgoingFrames>0);
  assert.deepEqual(errors,[]);
  console.log('PASS: two real Uno WASM browser UIs, native GrpcDc peer, create/resolve, offline PWA reload, durable IndexedDB draft isolation and reconnect synchronization.',bridge.counters);
}catch(e){
  console.error('UI peer counters',bridge.counters,'page errors',errors);
  for(const page of browser.contexts().flatMap(c=>c.pages()))console.error((await page.locator('body').ariaSnapshot()).slice(0,7000));
  throw e;
}finally{await browser.close();await bridge.close();await new Promise(r=>server.close(r));}
