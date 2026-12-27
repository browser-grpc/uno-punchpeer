import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, relative, sep, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { Network } from '/upstream/examples/mesh/network.mjs';
import { startNativeBridge } from '../tools/peer-bridge.mjs';

const root=await mkdtemp(join(tmpdir(),'punchpeer-relay-'));
const repositoryPath=join(root,'workspace.git');
const secret=randomBytes(32).toString('hex');
const relayEnv={GRPC_DC_RELAY_SECRET:secret,GRPC_DC_RELAY_SCOPES:'punchpeer',GRPC_DC_RELAY_LIMIT:'32',GRPC_DC_RELAY_PER_CREDENTIAL:'2',GRPC_DC_RELAY_LIFETIME:'60'};
const bin='/usr/local/bin/dc-relay';
const issue=role=>execFileSync(bin,['issue','punchpeer',role,'300'],{env:{...process.env,...relayEnv},encoding:'utf8'});
let bridge,network,server,browser,expose;
async function readyLine(child){
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let timer;
  try{return await Promise.race([lines.next().then(x=>{assert(x.value,'relay did not announce an endpoint');return x.value;}),new Promise((_,j)=>timer=setTimeout(()=>j(Error('relay listener readiness timed out')),20000))]);}
  finally{clearTimeout(timer);}
}
try{
  bridge=await startNativeBridge({repositoryPath,rendezvous:true});
  const descriptor=bridge.listener.descriptor('127.0.0.1');
  // Reuse the release's TCP/UDP paired relay adapter. Bind loopback only;
  // no public socket, no mesh advertising, no authentication bypass.
  network=new Network({host:'127.0.0.1',port:0,binary:bin,relayEnv});
  network.on('lost',()=>{});await network.listen();
  const address=`127.0.0.1:${network.port}`;
  await network.relay(address);
  const file=join(root,'listen');await writeFile(file,issue('listen'),{mode:0o600});
  expose=spawn(bin,['expose',`127.0.0.1:${descriptor.port}`],{env:{...process.env,GRPC_DC_RELAY_ADDR:address,GRPC_DC_RELAY_CREDENTIALS:file},stdio:['ignore','pipe','ignore']});
  const line=await readyLine(expose);assert.match(line,/^RELAY /);
  const [host,p]=line.slice(6).split(':');
  const [username,credential]=issue('dial').trim().split('\n');
  const relay={host,port:Number(p),iceServers:[{urls:`turn:${address}?transport=tcp`,username,credential}]};
  const roots={'/grpc/':resolve('node_modules/grpc-dc'),'/gen/':resolve('generated')};
  server=createServer(async(req,res)=>{try{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><title>Paired relay local test</title>');}
    for(const [prefix,dir] of Object.entries(roots))if(path.startsWith(prefix)){
      const file=resolve(dir,decodeURIComponent(path.slice(prefix.length))),rel=relative(dir,file);
      if(rel==='..'||rel.startsWith('..'+sep))break;
      const bytes=await readFile(file);res.writeHead(200,{'content-type':file.endsWith('.wasm')?'application/wasm':'text/javascript'});return res.end(bytes);
    }
    res.writeHead(404);res.end();
  }catch{res.writeHead(404);res.end();}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({headless:true});
  async function peer(fallback){
    const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const result=await page.evaluate(async({descriptor,relay,fallback})=>{
      const [{rendezvousChannel},{PunchPeerClient},{Finding,GetFinding,HistoryRequest}]=await Promise.all([import('/grpc/index.js'),import('/gen/punch_grpc_dc.js'),import('/gen/punch_pb.js')]);
      const channel=await rendezvousChannel(fallback?{...descriptor,port:9,candidates:undefined}:descriptor,{mode:'auto',directTimeoutMs:fallback?500:5000,timeoutMs:15000,relay});
      const client=new PunchPeerClient(channel);
      window.probe={
        async write(status,revision){const ack=await client.upsert(new Finding({id:'P-relay',title:'Synthetic relay finding',location:'Loopback',status,revision:BigInt(revision),baseRevision:BigInt(revision-1)}),{timeout:10000});return {rev:String(ack.revision),accepted:ack.accepted};},
        async read(){const f=await client.get(new GetFinding({id:'P-relay'}),{timeout:10000});return {status:f.status,revision:String(f.revision)};},
        async history(){const out=[];for await(const e of await client.history(new HistoryRequest({id:'P-relay',limit:10}),{timeout:10000}))out.push(String(e.revision));return out;},
        close(){channel.closeRendezvous();}
      };
      const stats=await channel.peerConnection.getStats();let pair;for(const s of stats.values())if(s.type==='transport'&&s.selectedCandidatePairId)pair=stats.get(s.selectedCandidatePairId);
      return {route:channel.route.route,reason:channel.route.reason,local:pair?stats.get(pair.localCandidateId)?.candidateType:null,remote:pair?stats.get(pair.remoteCandidateId)?.candidateType:null,relayProtocol:pair?stats.get(pair.localCandidateId)?.relayProtocol:null};
    },{descriptor,relay,fallback});
    return {page,result};
  }
  const direct=await peer(false);assert.equal(direct.result.route,'direct');
  assert.deepEqual(await direct.page.evaluate(()=>window.probe.write('open',1)),{rev:'1',accepted:1});
  const fallback=await peer(true);assert.equal(fallback.result.route,'relay');assert.equal(fallback.result.reason,'timeout');assert.equal(fallback.result.remote,'relay');assert(['relay','prflx'].includes(fallback.result.local));
  assert.deepEqual(await fallback.page.evaluate(()=>window.probe.read()),{status:'open',revision:'1'});
  assert.deepEqual(await fallback.page.evaluate(()=>window.probe.write('resolved',2)),{rev:'2',accepted:1});
  assert.deepEqual(await direct.page.evaluate(()=>window.probe.read()),{status:'resolved',revision:'2'});
  assert.deepEqual(await direct.page.evaluate(()=>window.probe.history()),['2','1']);
  assert.equal(execFileSync('git',['--git-dir='+repositoryPath,'rev-list','--count','refs/heads/workspace'],{encoding:'utf8'}).trim(),'2');
  assert.equal(bridge.counters.dataChannels,2);assert(bridge.counters.incomingFrames>0&&bridge.counters.outgoingFrames>0);
  console.log('PASS: direct rendezvous then forced direct timeout -> paired TURN/TCP fallback, same actual NuGet RPC peer and Git journal',direct.result,fallback.result,bridge.counters);
  await direct.page.evaluate(()=>window.probe.close());await fallback.page.evaluate(()=>window.probe.close());
}finally{
  await browser?.close();if(expose&&expose.exitCode===null){expose.kill();await new Promise(r=>expose.once('exit',r));}network?.close();if(server)await new Promise(r=>server.close(r));await bridge?.close();await rm(root,{recursive:true,force:true});
}
