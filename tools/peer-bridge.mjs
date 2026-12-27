import { signalingHandler } from 'grpc-dc/signaling_server';
import { RendezvousListener } from 'grpc-dc/rendezvous_server';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// Local signaling and opaque DataChannel-to-TCP forwarding. No RPC payload
// decoding here: the native C# process dispatches through the GrpcDc NuGet package.
export async function startNativeBridge({advertiseIp, udpPort,repositoryPath,checkpointInterval=100,rendezvous=false}={}){
  const native=spawn('/native/PunchPeer.Native',['/native/punch.desc',...(repositoryPath?[repositoryPath,String(checkpointInterval)]:[])],{stdio:['ignore','pipe','inherit']});
  const lines=createInterface({input:native.stdout});
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Native peer did not start')),15000);
    native.once('exit',code=>{clearTimeout(timer);reject(Error('Native peer exited '+code));});
    lines.on('line',line=>{console.log('[native]',line);if(line.startsWith('READY ')){clearTimeout(timer);resolve(Number(line.split(' ')[1]));}});
  }).catch(e=>{native.kill('SIGTERM');throw e;});
  const counters={dataChannels:0,incomingFrames:0,outgoingFrames:0};
  const sockets=new Set();
  const maxFrame=4*1024*1024;
  function serve(dc){
    counters.dataChannels++;
    const socket=connect({host:'127.0.0.1',port});
    sockets.add(socket);
    let pending=Buffer.alloc(0), closed=false;
    dc.binaryType='arraybuffer';
    const close=()=>{if(closed)return;closed=true;sockets.delete(socket);socket.destroy();try{dc.close();}catch{}};
    dc.addEventListener('message',event=>{
      const bytes=Buffer.from(event.data??event);
      if(!bytes.length||bytes.length>maxFrame){close();return;}
      counters.incomingFrames++;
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
        const frame=pending.subarray(4,4+size);pending=pending.subarray(4+size);
        counters.outgoingFrames++;
        dc.send(new Uint8Array(frame));
      }
    });
    socket.on('error',close);socket.on('close',close);
  }
  const handler=signalingHandler({serve},{
    ...(advertiseIp?{peerOptions:{localIps:[advertiseIp]}}:{}),
    ...(udpPort?{muxBind:{host:'0.0.0.0',port:udpPort}}:{}),
    onError:e=>console.error('[signaling]',e)
  });
  async function stopNative(signal){
    if(native.exitCode===null&&native.signalCode===null){const exited=new Promise(r=>native.once('exit',r));native.kill(signal);await exited;}
  }
  // Optional local rendezvous listener, sharing the native RPC dispatcher.
  // Explicitly enabled by the isolated relay test; do not publish it by default.
  let listener;
  if(rendezvous){
    try{listener=await RendezvousListener.bind({address:'127.0.0.1',port:0,...(typeof rendezvous==='object'?rendezvous:{}),onChannel:(dc,peer)=>{
      if(dc.label!=='grpc'){dc.close();return;}
      serve(dc);dc.addEventListener('close',()=>peer.close().catch(()=>{}));
    }});}catch(e){await handler.closePeers();await stopNative('SIGTERM');throw e;}
  }
  return {handler,counters,listener,
    // Internal local test seam: terminate only this synthetic spawned child, not a host process.
    crashNativeForTest:()=>stopNative('SIGKILL'),
    async close(){
      for(const socket of sockets)socket.destroy();
      listener?.close();
      await handler.closePeers();
      await stopNative('SIGTERM');
    }};
}
