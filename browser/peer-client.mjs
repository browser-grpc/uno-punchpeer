import { httpSignalingChannel, rendezvousChannel } from 'grpc-dc';
import { PunchPeerClient } from './generated/punch_grpc_dc.js';
import { Finding, ListFindings, HistoryRequest } from './generated/punch_pb.js';
let channel, client;
export function connectionLabel(){
  if(channel?.dataChannel.readyState!=='open')throw Error('Review peer is disconnected');
  return channel.route?.route==='relay'?'Connected • WebRTC via TURN':channel.route?.route==='direct'?'Connected • WebRTC direct':'Connected • WebRTC';
}
export async function connect() {
  if (channel?.dataChannel.readyState==='open') return 'Connected';
  disconnect();
  // A missing rendezvous endpoint preserves the default HTTP-signaled route.
  // An auth/error response is not treated as permission to use another route.
  const route=await fetch('/grpc-dc/rendezvous',{cache:'no-store'});
  if(route.status===404)channel=await httpSignalingChannel('/grpc-dc/signal',{connectTimeoutMs:15000});
  else {
    if(!route.ok)throw Error('Rendezvous unavailable');
    const {descriptor,relay}=await route.json();
    channel=await rendezvousChannel(descriptor,{mode:'auto',directTimeoutMs:3000,timeoutMs:20000,relay});
  }
  client=new PunchPeerClient(channel);
  if(channel.dataChannel.readyState!=='open') throw Error('Review peer is disconnected');
  return 'Connected';
}
function requirePeer(){
  if (!client || channel?.dataChannel.readyState!=='open') throw Error('Review peer is disconnected');
  return client;
}
export async function upsert(id,title,location,status,revision,photo,markPresent,markX,markY,baseRevision) {
  const response=await requirePeer().upsert(new Finding({id,title,location,status,revision:BigInt(revision),photoJpegBase64:photo,markPresent,markX,markY,baseRevision:BigInt(baseRevision)}),{timeout:5000});
  return JSON.stringify({revision:String(response.revision),accepted:response.accepted===1});
}
export async function list() {
  const items=[];
  for await(const item of await requirePeer().list(new ListFindings(),{timeout:5000})){
    items.push({id:item.id,title:item.title,location:item.location,status:item.status,revision:String(item.revision),photo:item.photoJpegBase64,markPresent:item.markPresent,markX:item.markX,markY:item.markY});
  }
  return JSON.stringify(items);
}
export async function history(id) {
  const entries=[];
  for await(const event of await requirePeer().history(new HistoryRequest({id,limit:20}),{timeout:15000})){
    entries.push({sequence:String(event.sequence),revision:String(event.revision),baseRevision:String(event.baseRevision),status:event.status,commit:event.commitOid});
  }
  return JSON.stringify(entries);
}
export function disconnect(){
  if(channel){if(channel.closeRendezvous)channel.closeRendezvous();else channel.closeSignaling();}
  channel=undefined;client=undefined;
}

// Findings/outbox are durable in this browser profile, independently of peer connectivity.
let dbPromise;
function db(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const request=indexedDB.open('punchpeer-local',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('workspace');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return dbPromise;
}
export async function loadDrafts(){
  const database=await db();
  return new Promise((resolve,reject)=>{
    const request=database.transaction('workspace','readonly').objectStore('workspace').get('findings');
    request.onsuccess=()=>resolve(request.result??'[]');
    request.onerror=()=>reject(request.error);
  });
}
let pendingWrite=Promise.resolve();
export async function saveDrafts(json){
  const write=pendingWrite.catch(()=>{}).then(async()=>{
    const database=await db();
    await new Promise((resolve,reject)=>{
      const tx=database.transaction('workspace','readwrite');
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      tx.objectStore('workspace').put(json,'findings');
    });
  });
  pendingWrite=write;
  await write;
  return 'Saved locally';
}
export async function prepareOffline(){
  if(!('serviceWorker' in navigator))return 'App shell cache unavailable';
  await navigator.serviceWorker.register('/service-worker.js',{type:'classic'});
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller){
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Offline cache activation timed out')),120000);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});
    });
  }
  // Activation guarantees the boot cache only. Uno pre-caches remaining
  // static assets in the background (including font data and our bridge).
  // Verify the actual required assets before telling an inspector to go offline.
  const {config}=await import(new URL('/uno-config.js',location.href).href);
  const required=[...new Set(['/','/index.html','/uno-config.js','/punchpeer-bridge.mjs','/manifest.webmanifest',
    ...config.offline_files.filter(path=>/\.(?:js|mjs|css|ttf|woff2?|svg|png)$/i.test(path))])];
  navigator.serviceWorker.controller.postMessage('uno-precache');
  const deadline=Date.now()+120000;
  while(Date.now()<deadline){
    const entries=await Promise.all(required.map(path=>caches.match(path,{ignoreSearch:true})));
    if(entries.every(response=>response?.ok))return 'Offline ready';
    await new Promise(resolve=>setTimeout(resolve,400));
  }
  throw Error('Offline app assets are still incomplete');
}


// Import/capture an optimized evidence JPEG. Canvas letterboxes onto a 4:3
// preview and caps the encoded image at 40,000 chars (fits one small DC RPC).
// No original photo is uploaded automatically, and EXIF/location metadata
// does not survive the browser canvas encoding.
export function pickPhoto(){
  return new Promise((resolve,reject)=>{
    const input=document.createElement('input');
    input.type='file';input.accept='image/*';
    if(/Android|iPhone|iPad/i.test(navigator.userAgent)) input.setAttribute('capture','environment');
    input.style.cssText='position:fixed;left:-10000px;top:0';
    document.body.append(input);
    const clean=()=>input.remove();
    input.addEventListener('cancel',()=>{clean();resolve('');},{once:true});
    input.addEventListener('change',async()=>{
      const file=input.files?.[0];clean();
      if(!file)return resolve('');
      if(!file.type.startsWith('image/')||file.size>32*1024*1024)return reject(Error('Choose an image under 32 MiB.'));
      const url=URL.createObjectURL(file);
      try{
        const image=new Image();
        image.src=url;
        await image.decode();
        const canvas=document.createElement('canvas');
        for(const width of [960,800,640,480,320,240]){
          canvas.width=width;canvas.height=Math.round(width*3/4);
          const ctx=canvas.getContext('2d');
          ctx.fillStyle='#183226';ctx.fillRect(0,0,canvas.width,canvas.height);
          const scale=Math.min(canvas.width/image.naturalWidth,canvas.height/image.naturalHeight);
          const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
          ctx.drawImage(image,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
          for(const quality of [0.82,0.7,0.58,0.45]){
            const jpeg=canvas.toDataURL('image/jpeg',quality).split(',')[1];
            if(jpeg.length<=40000)return resolve(jpeg);
          }
        }
        throw Error('Unable to compress the evidence image.');
      }catch(e){reject(e);}finally{URL.revokeObjectURL(url);}
    },{once:true});
    input.click();
  });
}
