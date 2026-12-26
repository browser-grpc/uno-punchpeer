import { startNativeBridge } from './peer-bridge.mjs';
import { startSite } from './serve.mjs';
const bridge=await startNativeBridge({storePath:process.env.PUNCHPEER_STORE||'/data/findings.json',advertiseIp:process.env.PUNCHPEER_ADVERTISE_IP,udpPort:process.env.PUNCHPEER_UDP_PORT?Number(process.env.PUNCHPEER_UDP_PORT):undefined});
const server=await startSite(Number(process.env.PORT||8080),'0.0.0.0',bridge.handler);
console.log(`PunchPeer listening on ${server.address().port}`);
let stopping=false;
async function stop(){
 if(stopping)return;stopping=true;
 await bridge.close();
 await new Promise(r=>server.close(r));
}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
