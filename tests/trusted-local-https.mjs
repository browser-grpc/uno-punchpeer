import { createServer, request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';

// Test-only TLS terminator. Trust is created inside the disposable Chromium
// image, never on the host; the guarded HTTP origin receives all headers.
export async function startTrustedLocalHttps(port){
  const root=await mkdtemp(join(tmpdir(),'punchpeer-tls-'));
  const at=name=>join(root,name), quiet=(cmd,args)=>execFileSync(cmd,args,{stdio:'ignore'});
  let srv;
  try{
    quiet('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1','-subj','/CN=PunchPeer Full App Test CA','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign','-keyout',at('ca.key'),'-out',at('ca.crt')]);
    quiet('openssl',['req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-keyout',at('server.key'),'-out',at('server.csr')]);
    await writeFile(at('server.ext'),'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n');
    quiet('openssl',['x509','-req','-in',at('server.csr'),'-CA',at('ca.crt'),'-CAkey',at('ca.key'),'-CAcreateserial','-out',at('server.crt'),'-days','1','-sha256','-extfile',at('server.ext')]);
    const nss=join(homedir(),'.pki','nssdb');await mkdir(nss,{recursive:true});
    try{await readFile(join(nss,'cert9.db'));}catch(e){if(e.code!=='ENOENT')throw e;quiet('certutil',['-N','-d','sql:'+nss,'--empty-password']);}
    quiet('certutil',['-A','-d','sql:'+nss,'-n','isolated full app test CA','-t','C,,','-i',at('ca.crt')]);
    const ca=await readFile(at('ca.crt'));
    srv=createServer({key:await readFile(at('server.key')),cert:await readFile(at('server.crt'))},(req,res)=>{
      const upstream=httpRequest({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers:req.headers},up=>{res.writeHead(up.statusCode,up.headers);up.pipe(res);});
      upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
      req.on('aborted',()=>upstream.destroy());req.pipe(upstream);
    });
    await new Promise((r,j)=>srv.once('error',j).listen(0,'127.0.0.1',r));
    const url=`https://127.0.0.1:${srv.address().port}/`;
    const status=path=>new Promise((r,j)=>httpsRequest(new URL(path,url),{ca},res=>{res.resume();r(res.statusCode);}).on('error',j).end());
    return {url,status,close:async()=>{await new Promise(r=>srv.close(r));await rm(root,{recursive:true,force:true});}};
  }catch(e){if(srv?.listening)await new Promise(r=>srv.close(r));await rm(root,{recursive:true,force:true});throw e;}
}
