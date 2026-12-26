import { httpSignalingChannel } from 'grpc-dc';
import { PunchPeerClient } from './generated/punch_grpc_dc.js';
import { Finding, ListFindings } from './generated/punch_pb.js';
let channel, client;
export async function connect() {
  if (channel?.dataChannel.readyState==='open') return 'Connected';
  disconnect();
  channel=await httpSignalingChannel('/grpc-dc/signal',{connectTimeoutMs:15000});
  client=new PunchPeerClient(channel);
  return channel.dataChannel.readyState==='open'?'Connected':'Disconnected';
}
function requirePeer(){
  if (!client || channel?.dataChannel.readyState!=='open') throw Error('Review peer is disconnected');
  return client;
}
export async function upsert(id,title,location,status,revision) {
  const response=await requirePeer().upsert(new Finding({id,title,location,status,revision:BigInt(revision)}),{timeout:5000});
  return String(response.revision);
}
export async function list() {
  const items=[];
  for await(const item of await requirePeer().list(new ListFindings(),{timeout:5000})){
    items.push({id:item.id,title:item.title,location:item.location,status:item.status,revision:String(item.revision)});
  }
  return JSON.stringify(items);
}
export function disconnect(){
  if(channel)channel.closeSignaling();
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
  await navigator.serviceWorker.register('/service-worker.js');
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller){
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Offline cache activation timed out')),120000);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});
    });
  }
  return 'Offline ready';
}
