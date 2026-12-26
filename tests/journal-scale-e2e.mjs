import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { startNativeBridge } from '../tools/peer-bridge.mjs';

// Bounded synthetic dataset validates the real default checkpoint interval,
// with actual browser WebRTC and published NuGet dispatch, not a load claim.
const directory=await mkdtemp(join(tmpdir(),'punchpeer-scale-'));
const repositoryPath=join(directory,'workspace.git');
const git=(...args)=>execFileSync('git',['--git-dir='+repositoryPath,...args],{encoding:'utf8'}).trim();
let bridge=await startNativeBridge({repositoryPath}); // default 100
const bundle=await readFile('/site/punchpeer-bridge.mjs');
const server=createServer(async(req,res)=>{
  if(await bridge.handler(req,res))return;
  if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>PunchPeer synthetic journal E2E</title>');}
  else if(req.url==='/punchpeer-bridge.mjs'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle);}
  else{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}/`;
const browser=await chromium.launch({headless:true});
const issues=[];
async function peer(){
  const context=await browser.newContext();const page=await context.newPage();page.on('pageerror',e=>issues.push(e.message));await page.goto(url);
  assert.equal(await page.evaluate(async()=>await(await import('/punchpeer-bridge.mjs')).connect()),'Connected');return {context,page};
}
const read=page=>page.evaluate(async()=>JSON.parse(await(await import('/punchpeer-bridge.mjs')).list()));
try{
  const a=await peer();
  const started=Date.now();
  for(let start=0;start<120;start+=20){
    const acknowledgements=await a.page.evaluate(async ({start})=>{
      const api=await import('/punchpeer-bridge.mjs');
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=48;const ctx=canvas.getContext('2d');ctx.fillStyle='#dfb885';ctx.fillRect(0,0,64,48);ctx.fillStyle='#205b4a';ctx.fillRect(12,12,40,8);
      const jpeg=canvas.toDataURL('image/jpeg',0.7).split(',')[1];
      const out=[];for(let i=start;i<start+20;i++){
        const marked=i%10===0;const id='S-'+String(i).padStart(3,'0');
        out.push(JSON.parse(await api.upsert(id,'Finding '+i,'Area '+i%5,i%2?'open':'resolved','1',marked?jpeg:'',marked?1:0,marked?500:0,marked?350:0,'0')));
      }return out;
    },{start});assert(acknowledgements.every(x=>x.accepted&&x.revision==='1'));
  }
  const initial=await read(a.page);assert.equal(initial.length,120,'server-stream must return entire workspace');
  for(let i=0;i<initial.length;i++){
    const item=initial[i];assert.equal(item.id,'S-'+String(i).padStart(3,'0'));assert.equal(item.revision,'1');assert.equal(item.status,i%2?'open':'resolved');
    assert.equal(item.markPresent,i%10===0?1:0);assert.equal(item.markX,i%10===0?500:0);assert.equal(item.markY,i%10===0?350:0);assert.equal(Boolean(item.photo),i%10===0);
  }
  assert.equal(new Set(initial.filter(x=>x.photo).map(x=>x.photo)).size,1,'same test evidence is reused');
  const updates=await a.page.evaluate(async items=>{const api=await import('/punchpeer-bridge.mjs');const result=[];for(const f of items)result.push(JSON.parse(await api.upsert(f.id,f.title,f.location,f.status==='open'?'resolved':'open','2',f.photo,f.markPresent,f.markX,f.markY,'1')));return result;},initial.slice(0,10));
  assert(updates.every(x=>x.accepted&&x.revision==='2'));
  const expected=await read(a.page);assert.equal(expected.length,120);
  const commits=git('rev-list','--first-parent','--reverse','refs/heads/workspace').split('\n');assert.equal(commits.length,130);
  const hasCheckpoint=commit=>git('ls-tree','--name-only',commit).split('\n').includes('checkpoint.pb');
  assert.deepEqual(commits.flatMap((commit,i)=>hasCheckpoint(commit)?[i+1]:[]),[100],'only the default hundredth event is checkpointed');
  const photoIds=commits.flatMap(commit=>{const names=git('ls-tree','--name-only',commit).split('\n');return names.includes('photo.jpg')?[git('rev-parse',commit+':photo.jpg')]:[];});assert.equal(photoIds.length,13);assert.equal(new Set(photoIds).size,1,'raw photo blob deduplicates across findings and updates');
  const elapsed=Date.now()-started;await a.context.close();await bridge.close();
  // Recovery includes checkpoint 100 plus 30 subsequent accepted events, fresh browser state.
  bridge=await startNativeBridge({repositoryPath});const b=await peer();assert.deepEqual(await read(b.page),expected);
  assert.equal(git('rev-list','--count','refs/heads/workspace'),'130');git('fsck','--full','--no-dangling');assert.deepEqual(issues,[]);
  console.log(`PASS: 120 findings, 130 accepted WebRTC writes, default checkpoint exactly event 100, single photo blob across 13 trees, recovery of checkpoint plus 30 events. Local fixture elapsed ${elapsed}ms (not a performance benchmark).`);
  await b.context.close();
}catch(e){console.error('Journal dataset E2E',bridge.counters,issues);throw e;}
finally{await browser.close();await bridge.close();await new Promise(r=>server.close(r));await rm(directory,{recursive:true,force:true});}
