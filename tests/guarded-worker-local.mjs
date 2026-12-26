import assert from 'node:assert/strict';
import { createServer, request } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { guardedHandler } from './quick-tunnel.mjs';
const root=await mkdtemp(join(tmpdir(),'guarded-worker-'));
const quiet=(cmd,args)=>execFileSync(cmd,args,{stdio:'ignore'});
let srv,browser;
const seen=[];
try {
  const at=f=>join(root,f);
  quiet('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=PunchPeer Local Test CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign','-keyout',at('ca.key'),'-out',at('ca.crt')]);
  quiet('openssl',['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-keyout',at('server.key'),'-out',at('server.csr')]);
  await writeFile(at('server.ext'),'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n');
  quiet('openssl',['x509','-req','-in',at('server.csr'),'-CA',at('ca.crt'),'-CAkey',at('ca.key'),'-CAcreateserial','-out',at('server.crt'),'-days','1','-sha256','-extfile',at('server.ext')]);
  const nss=join(homedir(),'.pki','nssdb'); await mkdir(nss,{recursive:true});
  quiet('certutil',['-N','-d','sql:'+nss,'--empty-password']);
  quiet('certutil',['-A','-d','sql:'+nss,'-n','isolated synthetic test CA','-t','C,,','-i',at('ca.crt')]);
  const html='<!doctype html><title>Guarded worker test</title><h1>Offline fixture</h1>';
  const worker=`self.addEventListener('install',e=>e.waitUntil(caches.open('pp-fixture').then(c=>c.add('/')).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(e.request.mode==='navigate')e.respondWith(caches.match('/').then(r=>r||fetch(e.request)))});`;
  const guard=guardedHandler(async(req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end(html);return true;}
    if(req.url==='/worker.js'){res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});res.end(worker);return true;}
    res.writeHead(404);res.end();return true;
  });
  srv=createServer({key:await readFile(at('server.key')),cert:await readFile(at('server.crt'))},async(req,res)=>{
    const matches=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(guard.cookieName+'='));
    const outcome=guard.isAllowed(req.headers.cookie)?'valid':matches.length===0?'missing':matches.length>1?'duplicate':'mismatch';
    const path=new URL(req.url,'https://localhost').pathname;
    res.on('finish',()=>seen.push({path,worker:req.headers['service-worker']==='script',cookie:outcome,status:res.statusCode}));
    await guard.handler(req,res);
  });
  await new Promise((r,j)=>srv.once('error',j).listen(0,'127.0.0.1',r));
  const url=`https://127.0.0.1:${srv.address().port}/`;
  const ca=await readFile(at('ca.crt'));
  const status=path=>new Promise((r,j)=>request(new URL(path,url),{ca,method:'GET'},res=>{res.resume();r(res.statusCode);}).on('error',j).end());
  assert.equal(await status('/'),403);assert.equal(await status('/worker.js'),403);
  browser=await chromium.launch({headless:true});
  const ctx=await browser.newContext({ignoreHTTPSErrors:false});
  await ctx.addCookies([{name:guard.cookieName,value:guard.token,url,secure:true,httpOnly:true,sameSite:'Lax'}]);
  const page=await ctx.newPage();
  assert.equal((await page.goto(url)).status(),200);
  assert.equal(await page.evaluate(()=>window.isSecureContext),true);
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/worker.js'); await navigator.serviceWorker.ready;});
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,{},{timeout:15000});
  assert(seen.some(s=>s.path==='/worker.js'&&s.worker&&s.cookie==='valid'&&s.status===200),'authenticated browser-managed worker fetch');
  await new Promise(r=>srv.close(r));srv=null;
  await ctx.setOffline(true);await page.reload({timeout:15000});await page.getByRole('heading',{name:'Offline fixture'}).waitFor({timeout:5000});
  assert(await page.evaluate(()=>!!navigator.serviceWorker.controller));
  console.log('PASS: trusted local HTTPS, guard rejects unauthenticated page and worker, Secure/HttpOnly/Lax authenticated service worker controls cached page after origin stops');
}finally{
  console.log('Request outcomes (no credentials):',JSON.stringify(seen));
  if(browser)await browser.close();if(srv)await new Promise(r=>srv.close(r));await rm(root,{recursive:true,force:true});
}
