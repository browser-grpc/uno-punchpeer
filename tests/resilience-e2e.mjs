import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { startSite } from '../tools/serve.mjs';
import { startNativeBridge } from '../tools/peer-bridge.mjs';

// This test owns a fresh temporary repository and its child native process only.
const root=await mkdtemp(join(tmpdir(),'punchpeer-resilience-'));
const repo=join(root,'workspace.git');
const lock=join(repo,'refs','heads','workspace.lock');
const git=(...args)=>execFileSync('git',['--git-dir='+repo,...args],{encoding:'utf8'}).trim();
let bridge=await startNativeBridge({repositoryPath:repo});
const site=await startSite(0,'127.0.0.1',(req,res)=>bridge.handler(req,res));
const url=`http://127.0.0.1:${site.address().port}/`;
const browser=await chromium.launch({headless:true});
const issues=[];
const title='Safety anchor';
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function enabled(p,name){const until=Date.now()+30000;while(Date.now()<until){if(await button(p,name).isEnabled().catch(()=>false))return;await new Promise(r=>setTimeout(r,150));}throw Error('Button not enabled: '+name);}
async function overlay(p){const el=p.locator('#uno-enable-accessibility');await el.waitFor({state:'attached',timeout:120000});await el.evaluate(e=>e.click());await button(p,'Connect review peer').waitFor({state:'attached',timeout:15000});}
async function open(mobile=false){const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1024,height:900}});const page=await ctx.newPage();page.on('pageerror',e=>issues.push(e.message));await page.goto(url);await overlay(page);await connect(page);return{ctx,page};}
async function connect(p){await enabled(p,'Connect review peer');await button(p,'Connect review peer').press('Enter');await enabled(p,'Disconnect');}
async function read(p,name){return p.evaluate(async name=>JSON.parse(await(await import('/punchpeer-bridge.mjs')).loadDrafts()).find(x=>x.title===name),name);}
async function draft(p,name,expected){const deadline=Date.now()+30000;let row;while(Date.now()<deadline){row=await read(p,name);if(row&&Object.entries(expected).every(([k,v])=>row[k]===v))return;await new Promise(r=>setTimeout(r,150));}throw Error('Unexpected persisted state for '+name+': '+JSON.stringify(row));}
async function add(p,name,location){await p.getByRole('textbox',{name:'What needs attention?'}).fill(name);await p.getByRole('textbox',{name:'Where?'}).fill(location);await button(p,'Add finding').press('Enter');await p.getByText(name,{exact:true}).waitFor({state:'attached',timeout:15000});}
async function disconnected(p){await p.getByRole('group',{name:'Offline • sync interrupted; local drafts retained',exact:true}).waitFor({state:'attached',timeout:20000});await enabled(p,'Connect review peer');}
let ownLock=false;
try {
 const a=await open(),b=await open(true);
 await add(a.page,title,'North landing');
 for(const p of [a.page,b.page])await draft(p,title,{revision:1,baseRevision:1,resolved:false,pending:false,conflict:false});
 await b.page.getByRole('group',{name:'Offline ready',exact:true}).waitFor({state:'attached',timeout:120000});
 assert.equal(git('rev-list','--count','refs/heads/workspace'),'1');
 const first=git('rev-parse','refs/heads/workspace');
 // Occupy the test repo's ref lock. Git can write objects but cannot publish the new commit.
 // The server must reject the write rather than ACK or publish in-memory state prematurely.
 await writeFile(lock,'synthetic lock',{flag:'wx'});ownLock=true;
 await button(a.page,'Resolve').press('Enter');
 await disconnected(a.page);
 await draft(a.page,title,{revision:2,baseRevision:1,resolved:true,pending:true,conflict:false});
 await draft(b.page,title,{revision:1,baseRevision:1,resolved:false,pending:false,conflict:false});
 assert.equal(git('rev-list','--count','refs/heads/workspace'),'1','failed ref update must not advance the log');
 assert.equal(git('rev-parse','refs/heads/workspace'),first,'failed write changes no visible branch state');
 await rm(lock);ownLock=false;
 console.log('PASS: forced Git ref-lock failure left the branch and remote UI unchanged; local draft retained.');
 // The remaining connected inspector experiences an abrupt native child death, not a polite UI disconnect.
 await bridge.crashNativeForTest();
 await disconnected(b.page);
 await b.ctx.setOffline(true);await b.page.reload({waitUntil:'domcontentloaded'});await overlay(b.page);
 await draft(b.page,title,{revision:1,resolved:false,pending:false});
 await add(b.page,'Emergency exit sign','Level 1');
 await draft(b.page,'Emergency exit sign',{revision:1,baseRevision:0,pending:true});
 await b.page.reload({waitUntil:'domcontentloaded'});await overlay(b.page);
 await draft(b.page,'Emergency exit sign',{revision:1,baseRevision:0,pending:true});
 // Fresh process on the same local journal. The original front-end URL stays identical.
 await bridge.close();bridge=await startNativeBridge({repositoryPath:repo});
 await connect(a.page);await a.page.getByText('North landing • Resolved',{exact:true}).waitFor({state:'attached',timeout:20000});
 await draft(a.page,title,{revision:2,baseRevision:2,resolved:true,pending:false,conflict:false});
 await b.ctx.setOffline(false);await connect(b.page);
 for(const p of [a.page,b.page]){
   await draft(p,title,{revision:2,baseRevision:2,resolved:true,pending:false,conflict:false});
   await draft(p,'Emergency exit sign',{revision:1,baseRevision:1,pending:false,conflict:false});
 }
 assert.equal(git('rev-list','--count','refs/heads/workspace'),'3','only previously accepted and two recovered pending edits are committed');
 git('fsck','--full','--no-dangling');assert.deepEqual(issues,[]);
 console.log('PASS: abrupt native SIGKILL, offline PWA reload and draft, reconnect to recovered Git journal, both independent inspectors converge.',bridge.counters);
}catch(e){console.error('Resilience E2E',bridge.counters,issues);for(const p of browser.contexts().flatMap(c=>c.pages()))console.error((await p.locator('body').ariaSnapshot()).slice(0,7000));throw e;}
finally{if(ownLock)await rm(lock,{force:true});await browser.close();await bridge.close();await new Promise(r=>site.close(r));await rm(root,{recursive:true,force:true});}
