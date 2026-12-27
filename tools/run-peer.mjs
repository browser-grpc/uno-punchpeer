import { startNativeBridge } from './peer-bridge.mjs';
import { startSite } from './serve.mjs';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const relayTest=process.env.PUNCHPEER_RELAY_TEST==='1';
// Opt-in synthetic test only; never attach a real workspace to the relay runner.
if(relayTest&&(process.env.PUNCHPEER_REPOSITORY||process.env.PUNCHPEER_STORE||existsSync('/data/workspace.git/HEAD')||existsSync('/data/findings.json')))throw Error('Relay test requires an empty synthetic workspace');
const temporary=relayTest?await mkdtemp(join(tmpdir(),'pp-mobile-relay-')):null;
const repositoryPath=temporary?join(temporary,'workspace.git'):process.env.PUNCHPEER_REPOSITORY||'/data/workspace.git';
if(!existsSync(repositoryPath+'/HEAD')&&(process.env.PUNCHPEER_STORE||existsSync('/data/findings.json')))throw Error('A legacy JSON workspace exists. Preserve it and migrate explicitly before opening a new journal.');
let bridge,relay,server,stopping=false;
async function stop(){
 if(stopping)return;stopping=true;
 if(relay)await relay.close();
 if(bridge)await bridge.close();
 if(server)await new Promise(r=>server.close(r));
 if(temporary)await rm(temporary,{recursive:true,force:true});
}
try{
 bridge=await startNativeBridge({repositoryPath,checkpointInterval:Number(process.env.PUNCHPEER_CHECKPOINT_INTERVAL||100),advertiseIp:process.env.PUNCHPEER_ADVERTISE_IP,udpPort:relayTest?undefined:process.env.PUNCHPEER_UDP_PORT?Number(process.env.PUNCHPEER_UDP_PORT):undefined,rendezvous:relayTest?{address:'0.0.0.0',port:40000}:false});
 if(relayTest){const {startPairedRelay}=await import('./paired-relay.mjs');relay=await startPairedRelay(bridge.listener,3478);}
 server=await startSite(Number(process.env.PORT||8080),'0.0.0.0',async(req,res)=>{
   if(new URL(req.url,'http://localhost').pathname==='/grpc-dc/rendezvous'&&relay){
     if(req.method!=='GET'){res.writeHead(405);res.end();return true;}
     const config=relay.configuration();res.writeHead(config?200:503,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(config??{error:'relay unavailable'}));return true;
   }
   return bridge.handler(req,res);
 });
 console.log(`PunchPeer listening on ${server.address().port}${relayTest?' (synthetic paired relay test)':''}`);
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
}catch(e){await stop();throw e;}
