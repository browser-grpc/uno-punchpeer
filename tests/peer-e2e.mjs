import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, relative, sep, join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { startNativeBridge } from '../tools/peer-bridge.mjs';

// An isolated durable store, reused only across the two native processes in this test.
const storeDir=await mkdtemp(join(tmpdir(),'punchpeer-durable-'));
const repositoryPath=join(storeDir,'workspace.git');
const checkpointInterval=2; // deliberately tiny only for the CI fixture
const git=(...args)=>execFileSync('git',['--git-dir='+repositoryPath,...args],{encoding:'utf8'}).trim();
let bridge=await startNativeBridge({repositoryPath,checkpointInterval});
const roots={ '/grpc/':resolve('node_modules/grpc-dc'), '/gen/':resolve('generated') };
const server=createServer(async(req,res)=>{
  try {
    if (await bridge.handler(req,res)) return;
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><meta charset=utf-8><title>PunchPeer transport probe</title>');}
    for(const [prefix,root] of Object.entries(roots)){
      if(path.startsWith(prefix)){
        const file=resolve(root,decodeURIComponent(path.slice(prefix.length)));
        const rel=relative(root,file);
        if(rel==='..'||rel.startsWith('..'+sep)){res.writeHead(403);return res.end();}
        const bytes=await readFile(file);
        res.writeHead(200,{'content-type':file.endsWith('.wasm')?'application/wasm':'text/javascript'});
        return res.end(bytes);
      }
    }
    res.writeHead(404);res.end('not found');
  }catch(e){res.writeHead(500);res.end('probe error');console.error(e);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${server.address().port}/`;
const browser=await chromium.launch({headless:true});
async function openPeer(){
  const context=await browser.newContext();
  const page=await context.newPage();
  page.on('pageerror',e=>console.error('[page]',e.message));
  await page.goto(url);
  const open=await page.evaluate(async()=>{
    const [{httpSignalingChannel},{PunchPeerClient},{Finding,GetFinding,HistoryRequest}]=await Promise.all([
      import('/grpc/index.js'),import('/gen/punch_grpc_dc.js'),import('/gen/punch_pb.js')]);
    const channel=await httpSignalingChannel('/grpc-dc/signal',{connectTimeoutMs:30000});
    const client=new PunchPeerClient(channel);
    const canvas=document.createElement('canvas');canvas.width=64;canvas.height=48;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#d6ad83';ctx.fillRect(0,0,64,48);ctx.fillStyle='#205b4a';ctx.fillRect(12,12,40,8);
    const photo=canvas.toDataURL('image/jpeg',0.7).split(',')[1];
    window.probe={
      async upsert(status,revision,baseRevision=revision-1){const ack=await client.upsert(new Finding({id:'P-42',title:'Guardrail',location:'Deck A',status,revision:BigInt(revision),baseRevision:BigInt(baseRevision),photoJpegBase64:photo,markPresent:1,markX:725,markY:400}),{timeout:10000});return {id:ack.id,revision:String(ack.revision),accepted:ack.accepted};},
      async get(){const f=await client.get(new GetFinding({id:'P-42'}),{timeout:10000});return {id:f.id,title:f.title,location:f.location,status:f.status,revision:String(f.revision),photo:f.photoJpegBase64,mark:[f.markPresent,f.markX,f.markY]};},
      async history(){const out=[];for await(const e of await client.history(new HistoryRequest({id:'P-42',limit:10}),{timeout:10000}))out.push({id:e.id,sequence:String(e.sequence),revision:String(e.revision),base:String(e.baseRevision),status:e.status,commit:e.commitOid});return out;},
      close(){channel.closeSignaling();}
    };
    return channel.dataChannel.readyState;
  });
  assert.equal(open,'open','actual RTCDataChannel must open');
  return {context,page};
}
try{
  const a=await openPeer();
  const b=await openPeer();
  assert.deepEqual(await a.page.evaluate(()=>window.probe.upsert('open',1)),{id:'P-42',revision:'1',accepted:1});
  const evidence=await b.page.evaluate(()=>window.probe.get());
  assert.deepEqual({...evidence,photo:undefined},{id:'P-42',title:'Guardrail',location:'Deck A',status:'open',revision:'1',mark:[1,725,400],photo:undefined});
  assert(evidence.photo.length>0,'real JPEG evidence must cross transport');
  assert.equal(git('rev-list','--count','refs/heads/workspace'),'1');
  assert.deepEqual(git('ls-tree','--name-only','refs/heads/workspace').split('\n'),['event.pb','photo.jpg']);
  const phase1={...bridge.counters};
  await a.page.evaluate(()=>window.probe.close());await b.page.evaluate(()=>window.probe.close());
  await a.context.close();await b.context.close();
  // First restart happens before any checkpoint exists: replay from genesis.
  await bridge.close();bridge=await startNativeBridge({repositoryPath,checkpointInterval});
  const c=await openPeer(),d=await openPeer();
  assert.deepEqual(await c.page.evaluate(()=>window.probe.get()),evidence,'event-only journal recovers before first checkpoint');
  assert.deepEqual(await d.page.evaluate(()=>window.probe.upsert('resolved',2)),{id:'P-42',revision:'2',accepted:1});
  assert.equal((await c.page.evaluate(()=>window.probe.get())).status,'resolved');
  assert.deepEqual(await c.page.evaluate(()=>window.probe.upsert('open',1)),{id:'P-42',revision:'2',accepted:0},'stale revision must not reopen newer finding');
  assert.deepEqual(await c.page.evaluate(()=>window.probe.upsert('open',3,0)),{id:'P-42',revision:'2',accepted:0},'newer claimed revision with stale base must not overwrite');
  assert.deepEqual(await d.page.evaluate(()=>window.probe.upsert('resolved',2)),{id:'P-42',revision:'2',accepted:1},'exact replay must be idempotent');
  assert.deepEqual(await c.page.evaluate(()=>window.probe.upsert('resolved',3)),{id:'P-42',revision:'3',accepted:1});
  const beforeRestart=await c.page.evaluate(()=>window.probe.get());
  assert.equal(beforeRestart.revision,'3');
  // One commit per accepted mutation only; exact replay and conflicts create no commits.
  assert.equal(git('rev-list','--count','refs/heads/workspace'),'3');
  const commits=git('rev-list','--reverse','--first-parent','refs/heads/workspace').split('\n');
  const names=commit=>git('ls-tree','--name-only',commit).split('\n');
  assert.deepEqual(names(commits[0]),['event.pb','photo.jpg']);
  assert.deepEqual(names(commits[1]),['checkpoint.pb','event.pb','photo.jpg']);
  assert.deepEqual(names(commits[2]),['event.pb','photo.jpg']);
  const photoOids=commits.map(commit=>git('rev-parse',commit+':photo.jpg'));assert.equal(new Set(photoOids).size,1,'unchanged JPEG must use one Git blob');
  assert(Number(git('cat-file','-s',commits[2]+':event.pb'))<512,'event is metadata protobuf rather than embedded JPEG');
  assert.equal(git('remote'),'','journal must not have a remote');
  assert.equal(beforeRestart.status,'resolved');assert.deepEqual(beforeRestart.mark,[1,725,400]);
  const phase2={...bridge.counters};
  await c.page.evaluate(()=>window.probe.close());await d.page.evaluate(()=>window.probe.close());
  await c.context.close();await d.context.close();
  // Second restart loads the checkpoint at commit 2 and replays the newer event at commit 3.
  await bridge.close();bridge=await startNativeBridge({repositoryPath,checkpointInterval});
  const e=await openPeer();
  assert.deepEqual(await e.page.evaluate(()=>window.probe.get()),beforeRestart,'protobuf checkpoint plus journal event replay across native process restart');
  assert.equal(bridge.counters.dataChannels,1);
  assert.deepEqual(await e.page.evaluate(()=>window.probe.upsert('open',4)),{id:'P-42',revision:'4',accepted:1});
  assert.equal(git('rev-list','--count','refs/heads/workspace'),'4');
  assert.deepEqual(names(git('rev-parse','refs/heads/workspace')),['checkpoint.pb','event.pb','photo.jpg']);
  git('fsck','--full','--no-dangling');
  const history=await e.page.evaluate(()=>window.probe.history());
  const actualCommits=git('rev-list','--first-parent','refs/heads/workspace').split('\n');
  assert.deepEqual(history.map(x=>x.commit),actualCommits);
  assert.deepEqual(history.map(x=>[x.id,x.sequence,x.revision,x.base,x.status]),[['P-42','4','4','3','open'],['P-42','3','3','2','resolved'],['P-42','2','2','1','resolved'],['P-42','1','1','0','open']]);
  assert.equal(phase1.dataChannels+phase2.dataChannels+bridge.counters.dataChannels,5);
  console.log(`PASS: 5 real browser RTCDataChannels across 3 native processes; event-only genesis replay, sparse checkpoint + later event replay, deduplicated JPEG, append, streamed history and Git fsck verified; ${phase1.incomingFrames+phase2.incomingFrames+bridge.counters.incomingFrames}/${phase1.outgoingFrames+phase2.outgoingFrames+bridge.counters.outgoingFrames} frame directions.`);
  await e.page.evaluate(()=>window.probe.close());await e.context.close();
}catch(e){console.error('Transport counters',bridge.counters);throw e;}
finally{
  await browser.close();
  await bridge.close();
  await new Promise(r=>server.close(r));
  await rm(storeDir,{recursive:true,force:true});
}
