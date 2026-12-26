import { chromium } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { startSite } from '../tools/serve.mjs';
import { startNativeBridge } from '../tools/peer-bridge.mjs';
process.env.PUNCHPEER_TRACE_REVISIONS='1';
const journalDir=await mkdtemp(join(tmpdir(),'punchpeer-conflict-'));
const repositoryPath=join(journalDir,'workspace.git');
const bridge=await startNativeBridge({repositoryPath});
const site=await startSite(0,'127.0.0.1',bridge.handler);
const url=`http://127.0.0.1:${site.address().port}/`;
const browser=await chromium.launch({headless:true});
const errors=[];
const title='Conflicting hinge';
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const text=(p,value)=>p.getByText(value,{exact:true});
async function open(mobile=false){
 const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1024,height:900}});
 const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url);await overlay(page);await connect(page);return{ctx,page};
}
async function overlay(page){const el=page.locator('#uno-enable-accessibility');await el.waitFor({state:'attached',timeout:120000});await el.evaluate(e=>e.click());await button(page,'Connect review peer').waitFor({state:'attached',timeout:15000});}
async function enabled(page,name){const until=Date.now()+30000;while(Date.now()<until){if(await button(page,name).isEnabled().catch(()=>false))return;await new Promise(r=>setTimeout(r,150));}throw Error('Button not enabled: '+name);}
async function connect(page){await enabled(page,'Connect review peer');await button(page,'Connect review peer').press('Enter');await enabled(page,'Disconnect');}
async function offline(peer){await button(peer.page,'Disconnect').press('Enter');await enabled(peer.page,'Connect review peer');await peer.ctx.setOffline(true);}
async function online(peer){await peer.ctx.setOffline(false);await connect(peer.page);}
async function state(page){return page.evaluate(async title=>{const row=JSON.parse(await (await import('/punchpeer-bridge.mjs')).loadDrafts()).find(x=>x.title===title);return row&&{revision:row.revision,baseRevision:row.baseRevision,pending:row.pending,conflict:row.conflict,resolved:row.resolved};},title);}
async function draft(page,expected){
 // Explicitly await the asynchronous IndexedDB read before testing its result.
 // A Promise passed to waitForFunction can itself look truthy before it resolves.
 const until=Date.now()+30000;let row;
 while(Date.now()<until){row=await state(page);if(row&&Object.entries(expected).every(([key,value])=>row[key]===value))return;await new Promise(r=>setTimeout(r,150));}
 throw Error('Persisted state did not match '+JSON.stringify(expected)+': '+JSON.stringify(row));
}
async function toggle(page,action,expected){await button(page,action).press('Enter');await draft(page,expected);}
try{
 const a=await open(),b=await open(true);
 await a.page.getByRole('textbox',{name:'What needs attention?'}).fill(title);
 await a.page.getByRole('textbox',{name:'Where?'}).fill('Door 3');
 await button(a.page,'Add finding').press('Enter');
 for(const p of [a.page,b.page]){await draft(p,{revision:1,baseRevision:1,resolved:false,pending:false,conflict:false});await text(p,title).waitFor({state:'attached',timeout:20000});await enabled(p,'Resolve');}
 await b.page.getByRole('group',{name:'Offline ready',exact:true}).waitFor({state:'attached',timeout:120000});
 // Two inspectors independently edit revision 1. A advances it twice while B is offline.
 await b.page.screenshot({path:'/artifacts/conflict-before-disconnect.png'});
 await offline(b);
 await b.page.screenshot({path:'/artifacts/conflict-after-disconnect.png'});
 await text(b.page,title).waitFor({state:'attached',timeout:10000});
 await toggle(b.page,'Resolve',{revision:2,baseRevision:1,resolved:true,pending:true,conflict:false});
 await toggle(a.page,'Resolve',{revision:2,baseRevision:2,resolved:true,pending:false});
 await toggle(a.page,'Reopen',{revision:3,baseRevision:3,resolved:false,pending:false});
 console.log('Before reconnect',await state(a.page),await state(b.page));
 await online(b);
 console.log('At reconnect',await state(b.page));
 await text(b.page,'Conflict • your change kept locally').waitFor({state:'attached',timeout:20000});
 await text(b.page,'Reviewer: Open • revision 3').waitFor({state:'attached',timeout:20000});
 await b.page.mouse.move(195,700);await b.page.mouse.wheel(0,1000);await new Promise(r=>setTimeout(r,700));
 await b.page.screenshot({path:'/artifacts/punchpeer-conflict.png'});
 await draft(b.page,{revision:2,baseRevision:1,resolved:true,pending:true,conflict:true});
 // The reviewer has not been silently overwritten. The conflict survives an offline reload.
 await draft(a.page,{revision:3,resolved:false,pending:false});
 await offline(b);await b.page.reload({waitUntil:'domcontentloaded'});await overlay(b.page);
 await text(b.page,'Conflict • your change kept locally').waitFor({state:'attached',timeout:30000});
 await draft(b.page,{revision:2,baseRevision:1,resolved:true,pending:true,conflict:true});
 assert.equal(await button(b.page,'Keep my change').isEnabled(),false,'resolution needs current reviewer view');
 await online(b);await enabled(b.page,'Keep my change');await button(b.page,'Keep my change').press('Enter');
 for(const p of [a.page,b.page])await draft(p,{revision:4,baseRevision:4,resolved:true,pending:false,conflict:false});
 // Second collision proves the opposite explicit choice: accept the reviewer version.
 await offline(b);
 await toggle(b.page,'Reopen',{revision:5,baseRevision:4,resolved:false,pending:true});
 await toggle(a.page,'Reopen',{revision:5,baseRevision:5,resolved:false,pending:false});
 await toggle(a.page,'Resolve',{revision:6,baseRevision:6,resolved:true,pending:false});
 await online(b);
 await text(b.page,'Reviewer: Resolved • revision 6').waitFor({state:'attached',timeout:20000});
 await draft(b.page,{revision:5,baseRevision:4,resolved:false,pending:true,conflict:true});
 await enabled(b.page,'Use reviewer version');await button(b.page,'Use reviewer version').press('Enter');
 for(const p of [a.page,b.page])await draft(p,{revision:6,baseRevision:6,resolved:true,pending:false,conflict:false});
 assert.equal(bridge.counters.dataChannels,5);assert.deepEqual(errors,[]);
 assert.equal(execFileSync('git',['--git-dir='+repositoryPath,'rev-list','--count','refs/heads/workspace'],{encoding:'utf8'}).trim(),'6','conflicts and discard must not create journal commits');
 console.log('PASS: independent Uno inspectors, optimistic revision conflicts, offline reload retains unmerged edit, both explicit resolution choices converge.',bridge.counters);
}catch(e){console.error('Conflict E2E',bridge.counters,errors);for(const p of browser.contexts().flatMap(c=>c.pages()))console.error('Local draft',await state(p).catch(()=>null));for(const [i,p] of browser.contexts().flatMap(c=>c.pages()).entries()){console.error((await p.locator('body').ariaSnapshot()).slice(0,7000));await p.screenshot({path:'/artifacts/conflict-failure-'+i+'.png'}).catch(()=>{});}throw e;}
finally{await browser.close();await bridge.close();await new Promise(r=>site.close(r));await rm(journalDir,{recursive:true,force:true});}
