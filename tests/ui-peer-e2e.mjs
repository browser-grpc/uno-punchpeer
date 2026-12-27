import { chromium, webkit, devices } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startSite } from '../tools/serve.mjs';
import { startNativeBridge } from '../tools/peer-bridge.mjs';
import { guardedHandler, startQuickTunnel, verifyGuard } from './quick-tunnel.mjs';
verifyGuard();
const journalDir=await mkdtemp(join(tmpdir(),'punchpeer-ui-'));
const bridge=await startNativeBridge({repositoryPath:join(journalDir,'workspace.git')});
const externalTunnel=process.env.PUNCHPEER_QUICK_TUNNEL==='1';
const localHttps=process.env.PUNCHPEER_LOCAL_HTTPS==='1';
assert(!(externalTunnel&&localHttps),'choose exactly one HTTPS mode');
const guard=externalTunnel||localHttps?guardedHandler(bridge.handler):null;
const workerRequests=[];
const guardedSignal=guard?async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(req.headers['service-worker']==='script'||path==='/service-worker.js'){
    const matches=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(guard.cookieName+'='));
    const cookie=guard.isAllowed(req.headers.cookie)?'valid':matches.length===0?'missing':matches.length>1?'duplicate':'mismatch';
    res.on('finish',()=>{const entry={worker:req.headers['service-worker']==='script',cookie,status:res.statusCode};workerRequests.push(entry);console.log('Worker origin outcome',JSON.stringify(entry));});
  }
  return guard.handler(req,res);
}:bridge.handler;
const server=await startSite(0,'127.0.0.1',guardedSignal);
let url=`http://127.0.0.1:${server.address().port}/`, tunnel, tls, browser;
const errors=[];
const useWebKit=process.env.PUNCHPEER_BROWSER==='webkit';
const recordDir=process.env.PUNCHPEER_RECORD_DIR;
const recordings=[];let readyAt=0,finishedAt=0;
const demoPause=ms=>recordDir?new Promise(r=>setTimeout(r,ms)):Promise.resolve();
async function demoScroll(page,delta){if(recordDir){await page.mouse.move(190,700);await page.mouse.wheel(0,delta);await demoPause(900);}};
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const text=(page,value)=>page.getByText(value,{exact:true});
async function enabled(page,name){
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){if(await button(page,name).isEnabled().catch(()=>false))return;await new Promise(r=>setTimeout(r,200));}
  throw Error('Button did not become enabled: '+name);
}
async function open(mobile=false){
  const viewport=mobile?{width:390,height:844}:{width:1024,height:900};
  const ctx=await browser.newContext({viewport,ignoreHTTPSErrors:false,...(useWebKit&&mobile?{isMobile:true,hasTouch:true,userAgent:devices['iPhone 13'].userAgent}:{}),...(recordDir?{recordVideo:{dir:recordDir,size:viewport}}:{})});
  if(guard)await ctx.addCookies([{name:guard.cookieName,value:guard.token,url,secure:true,httpOnly:true,sameSite:'Lax'}]);
  const startedAt=Date.now();
  const page=await ctx.newPage();
  if(recordDir)recordings.push({ctx,video:page.video(),name:mobile?'phone':'desktop',startedAt});
  page.on('pageerror',e=>errors.push(e.message));
  // HTTPS cold starts can spend longer than 30s on Uno WASM assets.
  await page.goto(url,{waitUntil:'commit',timeout:guard?120000:30000});
  const enable=page.locator('#uno-enable-accessibility');
  await enable.waitFor({state:'attached',timeout:guard?240000:120000});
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
  await demoPause(1500);
  await button(page,'Add finding').press('Enter');
  await text(page,title).waitFor({state:'attached',timeout:15000});
}
async function persisted(page,title,expected){
  const until=Date.now()+30000;let row;
  while(Date.now()<until){row=await page.evaluate(async title=>JSON.parse(await(await import('/punchpeer-bridge.mjs')).loadDrafts()).find(f=>f.title===title),title);if(row&&Object.entries(expected).every(([k,v])=>row[k]===v))return;await new Promise(r=>setTimeout(r,150));}
  throw Error('Demo finding did not reach expected persisted state: '+JSON.stringify(expected));
}
try{
  if(externalTunnel){tunnel=await startQuickTunnel(server.address().port,guard);url=tunnel.origin+'/';}
  if(localHttps){const {startTrustedLocalHttps}=await import('./trusted-local-https.mjs');tls=await startTrustedLocalHttps(server.address().port);url=tls.url;assert.equal(await tls.status('/'),403);assert.equal(await tls.status('/service-worker.js'),403);console.log('PASS: trusted local HTTPS refuses unauthenticated app and worker');}
  browser=await (useWebKit?webkit:chromium).launch({headless:true});
  const a=await open(),b=await open(true);
  await connectPage(a.page);await connectPage(b.page);
  if(recordDir){for(const p of [a.page,b.page])await p.getByRole('group',{name:'Offline ready',exact:true}).waitFor({state:'attached',timeout:120000});readyAt=Date.now();await demoPause(4000);}
  const formA=await text(a.page,'New finding').boundingBox(), listA=await text(a.page,'Punch list').boundingBox();
  const formB=await text(b.page,'New finding').boundingBox(), listB=await text(b.page,'Punch list').boundingBox();
  assert(formA&&listA&&listA.x>formA.x,'desktop must use side-by-side form and list');
  assert(formB&&listB&&listB.y>formB.y,'phone must stack form and list');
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
  await demoPause(2200);
  // Locate the synthetic fixture in the *rendered canvas*, not the semantic
  // overlay: Uno's accessibility bounds can lag after layout changes.
  await a.page.getByRole('img',{name:'Finding photo preview'}).waitFor({state:'attached'});
  async function fixtureBounds(page){
    const screenshot=(await page.screenshot({animations:'disabled'})).toString('base64');
    return page.evaluate(async data=>{
      const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
      const rgba=ctx.getImageData(0,0,img.width,img.height).data;
      let left=img.width,top=img.height,right=-1,bottom=-1;
      for(let y=0;y<img.height;y+=2)for(let x=0;x<img.width;x+=2){
        const i=(y*img.width+x)*4;
        if(Math.abs(rgba[i]-216)<5&&Math.abs(rgba[i+1]-210)<5&&Math.abs(rgba[i+2]-196)<5){
          left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
        }
      }
      return {x:left,y:top,width:right-left+1,height:bottom-top+1};
    },screenshot);
  }
  const preview=await fixtureBounds(a.page);
  assert(preview.width>200&&preview.height>150&&Math.abs(preview.width/preview.height-4/3)<0.05,'rendered photo preview bounds');
  await a.page.mouse.click(preview.x+preview.width*0.76,preview.y+preview.height*0.63);
  await a.page.getByRole('group',{name:'Photo ready • defect marked',exact:true}).waitFor({state:'attached',timeout:15000});
  await demoPause(2400);
  await add(a.page,'Loose handrail','Level 2');
  await text(b.page,'Loose handrail').waitFor({state:'attached',timeout:20000});
  const marker=await a.page.evaluate(async()=>JSON.parse(await (await import('/punchpeer-bridge.mjs')).loadDrafts()).find(f=>f.title==='Loose handrail'));
  console.log('Persisted normalized marker',marker?.markX,marker?.markY);
  assert(marker?.marked && Math.abs(marker.markX-760)<45 && Math.abs(marker.markY-630)<45,'marker must persist within 4.5% of the pointer location');
  await text(b.page,'Photo evidence • marked defect').waitFor({state:'attached',timeout:20000});
  await demoScroll(b.page,900);await demoPause(4000);
  await button(b.page,'Resolve').press('Enter');
  await text(a.page,'Level 2 • Resolved').waitFor({state:'attached',timeout:20000});
  await demoPause(4000);await demoScroll(b.page,-1500);
  await b.page.getByRole('group',{name:'Offline ready',exact:true}).waitFor({state:'attached',timeout:120000});
  await b.page.waitForFunction(async()=>{const {config}=await import('/uno-config.js');const fonts=config.offline_files.filter(path=>/\.(ttf|woff2?)$/i.test(path));return fonts.length>0 && (await Promise.all(fonts.map(path=>caches.match(path,{ignoreSearch:true})))).every(response=>response?.ok);},null,{timeout:120000});
  await button(b.page,'Disconnect').press('Enter');
  await enabled(b.page,'Connect review peer');
  await demoPause(2500);
  // Go genuinely offline, reload the cached application, and create a durable draft.
  await b.ctx.setOffline(true);
  await b.page.reload({waitUntil:'domcontentloaded'});
  await b.page.locator('#uno-enable-accessibility').waitFor({state:'attached',timeout:120000});
  await b.page.locator('#uno-enable-accessibility').evaluate(el=>el.click());
  await text(b.page,'Loose handrail').waitFor({state:'attached',timeout:30000});
  await text(b.page,'Photo evidence • marked defect').waitFor({state:'attached',timeout:15000});
  await add(b.page,'Unmarked panel','Electrical room');
  await demoScroll(b.page,1500);await demoPause(3500);
  // Reload once again while still offline: IndexedDB must preserve the draft.
  await b.page.reload({waitUntil:'domcontentloaded'});
  await b.page.locator('#uno-enable-accessibility').waitFor({state:'attached',timeout:120000});
  await b.page.locator('#uno-enable-accessibility').evaluate(el=>el.click());
  await text(b.page,'Unmarked panel').waitFor({state:'attached',timeout:30000});
  assert.equal(await text(a.page,'Unmarked panel').count(),0,'offline draft must remain local');
  await demoScroll(b.page,1500);await demoPause(4000);await demoScroll(b.page,-1500);
  await b.ctx.setOffline(false);
  await connectPage(b.page);
  await text(a.page,'Unmarked panel').waitFor({state:'attached',timeout:20000});
  assert.equal(bridge.counters.dataChannels,3,'two initial peer channels plus one reconnect');
  assert(bridge.counters.incomingFrames>0&&bridge.counters.outgoingFrames>0);
  assert.deepEqual(errors,[]);
  if(localHttps)assert(workerRequests.some(s=>s.worker&&s.cookie==='valid'&&s.status===200),'trusted HTTPS browser-managed worker fetch must be authenticated');
  await button(a.page,'View history for Loose handrail').press('Enter');
  await text(a.page,'Revision 2 • Resolved').waitFor({state:'attached',timeout:20000});
  await text(a.page,'Revision 1 • Open').waitFor({state:'attached',timeout:15000});
  await a.page.getByText(/^Event 2 • Git [0-9a-f]{12}$/).waitFor({state:'attached',timeout:15000});
  await a.page.mouse.move(950,700);await a.page.mouse.wheel(0,900);await new Promise(r=>setTimeout(r,700));
  if(process.env.PUNCHPEER_ARTIFACTS)await a.page.screenshot({path:process.env.PUNCHPEER_ARTIFACTS+'/punchpeer-history.png',animations:'disabled'});
  await demoPause(3500);await button(a.page,'Hide history for Loose handrail').press('Enter');
  if(recordDir){
    // Real two-inspector conflict from the same reviewed finding, not a second staged screen.
    const finding='Loose handrail';
    for(const p of [a.page,b.page])await persisted(p,finding,{revision:2,baseRevision:2,pending:false,resolved:true});
    await demoScroll(b.page,-1500);await button(b.page,'Disconnect').press('Enter');await enabled(b.page,'Connect review peer');await b.ctx.setOffline(true);await demoPause(1000);
    await demoScroll(b.page,1000);await button(b.page,'Reopen').press('Enter');await persisted(b.page,finding,{revision:3,baseRevision:2,pending:true,resolved:false});await demoPause(2000);
    await button(a.page,'Reopen').press('Enter');await persisted(a.page,finding,{revision:3,baseRevision:3,pending:false,resolved:false});
    // Findings are alphabetically ordered; the first Resolve is Loose handrail.
    assert.equal(await button(a.page,'Resolve').count(),2);await button(a.page,'Resolve').first().press('Enter');await persisted(a.page,finding,{revision:4,baseRevision:4,pending:false,resolved:true});await demoPause(1500);
    await demoScroll(b.page,-1500);await b.ctx.setOffline(false);await connectPage(b.page);
    await text(b.page,'Conflict • your change kept locally').waitFor({state:'attached',timeout:20000});await persisted(b.page,finding,{revision:3,baseRevision:2,pending:true,resolved:false,conflict:true});
    await demoScroll(b.page,1500);await demoPause(4000);
    if(process.env.PUNCHPEER_ARTIFACTS)await b.page.screenshot({path:process.env.PUNCHPEER_ARTIFACTS+'/punchpeer-demo-conflict.png',animations:'disabled'});
    await button(b.page,'Keep my change').press('Enter');
    for(const p of [a.page,b.page])await persisted(p,finding,{revision:5,baseRevision:5,pending:false,resolved:false,conflict:false});
    await demoPause(3500);
    assert.equal(bridge.counters.dataChannels,4,'recorded conflict includes actual reconnect');
  }

  await demoScroll(b.page,1500);await demoPause(5000);
  if(process.env.PUNCHPEER_ARTIFACTS){
    await mkdir(process.env.PUNCHPEER_ARTIFACTS,{recursive:true});
    await a.page.mouse.move(950,150);await a.page.mouse.wheel(0,-2500);
    await b.page.mouse.move(190,700);await b.page.mouse.wheel(0,-2500);await new Promise(r=>setTimeout(r,700));
    await a.page.screenshot({path:process.env.PUNCHPEER_ARTIFACTS+'/punchpeer-desktop.png',animations:'disabled'});
    await b.page.screenshot({path:process.env.PUNCHPEER_ARTIFACTS+'/punchpeer-mobile.png',animations:'disabled'});
    await b.page.mouse.move(190,700);await b.page.mouse.wheel(0,900);await new Promise(r=>setTimeout(r,700));
    await b.page.screenshot({path:process.env.PUNCHPEER_ARTIFACTS+'/punchpeer-mobile-evidence.png',animations:'disabled'});
  }
  finishedAt=Date.now();
  console.log('Browser engine',useWebKit?'WebKit (Linux, mobile emulation)':'Chromium');
  console.log('PASS: two real Uno WASM browser UIs, native GrpcDc peer, create/resolve, offline PWA reload, durable IndexedDB draft isolation, reconnect synchronization, and Git-backed revision history.',bridge.counters);
}catch(e){
  console.error('UI peer counters',bridge.counters,'page errors',errors);
  for(const page of (browser?.contexts()??[]).flatMap(c=>c.pages()))console.error((await page.locator('body').ariaSnapshot()).slice(0,7000));
  if(guard)throw Error(String(e.message).replace(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g,'[temporary origin]'));
  throw e;
}finally{
  if(recordDir&&recordings.length){
    await Promise.all(recordings.map(async r=>{await r.ctx.close();await r.video.saveAs(recordDir+'/'+r.name+'.webm');}));
    await writeFile(recordDir+'/timing.json',JSON.stringify({readyAt,finishedAt,pages:recordings.map(({name,startedAt})=>({name,startedAt}))}));
  }
  await browser?.close();await tunnel?.close();await tls?.close();await bridge.close();await new Promise(r=>server.close(r));await rm(journalDir,{recursive:true,force:true});
}
