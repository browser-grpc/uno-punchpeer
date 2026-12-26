import { startNativeBridge } from './peer-bridge.mjs';
import { startSite } from './serve.mjs';
import { existsSync } from 'node:fs';
const repositoryPath=process.env.PUNCHPEER_REPOSITORY||'/data/workspace.git';
if(!existsSync(repositoryPath+'/HEAD')&&(process.env.PUNCHPEER_STORE||existsSync('/data/findings.json')))throw Error('A legacy JSON workspace exists. Preserve it and migrate explicitly before opening a new journal.');
const bridge=await startNativeBridge({repositoryPath,checkpointInterval:Number(process.env.PUNCHPEER_CHECKPOINT_INTERVAL||100),advertiseIp:process.env.PUNCHPEER_ADVERTISE_IP,udpPort:process.env.PUNCHPEER_UDP_PORT?Number(process.env.PUNCHPEER_UDP_PORT):undefined});
const server=await startSite(Number(process.env.PORT||8080),'0.0.0.0',bridge.handler);
console.log(`PunchPeer listening on ${server.address().port}`);
let stopping=false;
async function stop(){
 if(stopping)return;stopping=true;
 await bridge.close();
 await new Promise(r=>server.close(r));
}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
