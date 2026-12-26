import { chromium } from 'playwright';
import { signalingHandler } from 'grpc-dc/signaling_server';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const native = spawn('/native/PunchPeer.Native',['/native/punch.desc'],{stdio:['ignore','pipe','inherit']});
const lines = createInterface({input:native.stdout});
const port = await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Native peer did not start')),15000);
  native.once('exit',code=>{clearTimeout(timer);reject(Error('Native peer exited '+code));});
  lines.on('line',line=>{console.log('[native]',line);if(line.startsWith('READY ')){clearTimeout(timer);resolve(Number(line.split(' ')[1]));}});
});
let dataChannels=0, incomingFrames=0, outgoingFrames=0;
const sockets=new Set();
const maxFrame=4*1024*1024;
const signal=signalingHandler({serve(dc) {
  // Forward opaque gRPC-DC frames only; the .NET package performs RPC dispatch.
  dataChannels++;
  const socket=connect({host:'127.0.0.1',port});
  sockets.add(socket);
  let pending=Buffer.alloc(0);
  dc.binaryType='arraybuffer';
  const close=()=>{sockets.delete(socket);socket.destroy();try{dc.close();}catch{}};
  dc.addEventListener('message',event=>{
    const bytes=Buffer.from(event.data ?? event);
    if(!bytes.length || bytes.length>maxFrame){close();return;}
    incomingFrames++;
    const size=Buffer.alloc(4);size.writeUInt32BE(bytes.length);
    socket.write(Buffer.concat([size,bytes]));
  });
  dc.addEventListener('close',close);
  socket.on('data',chunk=>{
    pending=Buffer.concat([pending,chunk]);
    while(pending.length>=4){
      const size=pending.readUInt32BE(0);
      if(!size||size>maxFrame){close();return;}
      if(pending.length<4+size)break;
      const frame=pending.subarray(4,4+size);
      pending=pending.subarray(4+size);
      outgoingFrames++;
      dc.send(new Uint8Array(frame));
    }
  });
  socket.on('error',close);
  socket.on('close',close);
}}, {onError:e=>console.error('[signaling]',e)});
const roots={ '/grpc/':resolve('node_modules/grpc-dc'), '/gen/':resolve('generated') };
const server=createServer(async(req,res)=>{
  try {
    if (await signal(req,res)) return;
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
    const [{httpSignalingChannel},{PunchPeerClient},{Finding,GetFinding}]=await Promise.all([
      import('/grpc/index.js'),import('/gen/punch_grpc_dc.js'),import('/gen/punch_pb.js')]);
    const channel=await httpSignalingChannel('/grpc-dc/signal',{connectTimeoutMs:30000});
    const client=new PunchPeerClient(channel);
    window.probe={
      async upsert(status,revision){const ack=await client.upsert(new Finding({id:'P-42',title:'Guardrail',location:'Deck A',status,revision:BigInt(revision)}),{timeout:10000});return {id:ack.id,revision:String(ack.revision)};},
      async get(){const f=await client.get(new GetFinding({id:'P-42'}),{timeout:10000});return {id:f.id,title:f.title,location:f.location,status:f.status,revision:String(f.revision)};},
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
  assert.deepEqual(await a.page.evaluate(()=>window.probe.upsert('open',1)),{id:'P-42',revision:'1'});
  assert.deepEqual(await b.page.evaluate(()=>window.probe.get()),{id:'P-42',title:'Guardrail',location:'Deck A',status:'open',revision:'1'});
  assert.deepEqual(await b.page.evaluate(()=>window.probe.upsert('resolved',2)),{id:'P-42',revision:'2'});
  assert.equal((await a.page.evaluate(()=>window.probe.get())).status,'resolved');
  assert.equal((await a.page.evaluate(()=>window.probe.upsert('open',1))).revision,'2','stale revision must not reopen newer finding');
  await b.page.evaluate(()=>window.probe.close());await b.context.close();
  const c=await openPeer();
  assert.equal((await c.page.evaluate(()=>window.probe.get())).revision,'2');
  assert.equal(dataChannels,3);
  assert(incomingFrames>0&&outgoingFrames>0);
  console.log(`PASS: 3 real browser RTCDataChannels, two isolated peers exchanged findings via GrpcDc 0.58.1 NuGet native review peer; reconnect, stale revision, and ${incomingFrames}/${outgoingFrames} frame directions verified.`);
  await a.page.evaluate(()=>window.probe.close());await c.page.evaluate(()=>window.probe.close());
}catch(e){console.error('Transport counters',{dataChannels,incomingFrames,outgoingFrames});throw e;}
finally{
  await browser.close();
  for(const socket of sockets)socket.destroy();
  await signal.closePeers();
  await new Promise(r=>server.close(r));
  native.kill('SIGTERM');
}
