import { Network } from '/upstream/examples/mesh/network.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';

// Synthetic, loopback-published test only. Reuse the exact upstream paired
// relay and TCP/UDP adapter; no general-purpose or anonymous relay service.
export async function startPairedRelay(listener,port){
  const bin='/usr/local/bin/dc-relay';
  const root=await mkdtemp(join(tmpdir(),'pp-relay-'));
  const relayEnv={GRPC_DC_RELAY_SECRET:randomBytes(32).toString('hex'),GRPC_DC_RELAY_SCOPES:'punchpeer',GRPC_DC_RELAY_LIMIT:'32',GRPC_DC_RELAY_PER_CREDENTIAL:'2',GRPC_DC_RELAY_LIFETIME:'600'};
  const issue=(role,seconds)=>execFileSync(bin,['issue','punchpeer',role,String(seconds)],{env:{...process.env,...relayEnv},encoding:'utf8'});
  const network=new Network({host:'0.0.0.0',port,binary:bin,relayEnv});
  let expose,alternate,closed=false,readyTimer;
  const close=async()=>{
    if(closed)return;closed=true;clearTimeout(readyTimer);
    if(expose&&expose.exitCode===null){const exited=new Promise(r=>expose.once('exit',r));expose.kill();await exited;}
    network.close();await rm(root,{recursive:true,force:true});
  };
  try{
    network.on('lost',()=>{alternate=undefined;});await network.listen();
    // 127.0.0.1 is the explicitly selected host-loopback address of the test.
    // Only the TCP relay port is mapped to the host by the local Docker run.
    const address=`127.0.0.1:${network.port}`;
    await network.relay(address);
    const descriptor=listener.descriptor('127.0.0.1');
    const file=join(root,'listen');await writeFile(file,issue('listen',3600),{mode:0o600});
    expose=spawn(bin,['expose',`127.0.0.1:${descriptor.port}`],{env:{...process.env,GRPC_DC_RELAY_ADDR:address,GRPC_DC_RELAY_CREDENTIALS:file},stdio:['ignore','pipe','ignore']});
    await new Promise((ok,fail)=>{
      readyTimer=setTimeout(()=>fail(Error('paired relay listener timed out')),20000);
      expose.once('error',fail);expose.once('exit',()=>{alternate=undefined;fail(Error('paired relay listener exited'));});
      createInterface({input:expose.stdout}).on('line',line=>{
        if(line.startsWith('WITHDRAW')){alternate=undefined;return;}
        if(!line.startsWith('RELAY '))return;
        const [host,p]=line.slice(6).split(':');
        alternate={host,port:Number(p)};clearTimeout(readyTimer);ok();
      });
    });
    return {close,configuration(){
      if(!alternate)return null;
      const [username,credential]=issue('dial',900).trim().split('\n');
      return {descriptor,relay:{...alternate,iceServers:[{urls:`turn:${address}?transport=tcp`,username,credential}]}};
    }};
  }catch(e){await close();throw e;}
}
