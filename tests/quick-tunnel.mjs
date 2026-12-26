import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

// Test-only access guard. Every HTTP request, including signaling and service
// worker assets, requires a fresh per-run cookie. Never use a real workspace.
export function guardedHandler(handler){
  const token=randomBytes(32).toString('hex');
  const cookieName='punchpeer_test';
  const isAllowed=header=>{
    const values=(header??'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(cookieName+'='));
    if(values.length!==1)return false;
    const value=Buffer.from(values[0].slice(cookieName.length+1));
    const expected=Buffer.from(token);
    return value.length===expected.length&&timingSafeEqual(value,expected);
  };
  return {isAllowed,cookieName,token,handler:async(req,res)=>{
    if(!isAllowed(req.headers.cookie)){
      res.writeHead(403,{'Cache-Control':'private, no-store','Content-Type':'text/plain'});
      res.end('Test workspace access denied');return true;
    }
    return handler(req,res);
  }};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function startQuickTunnel(port,guard){
  const local=`http://127.0.0.1:${port}/`;
  assert.equal((await fetch(local,{signal:AbortSignal.timeout(5000)})).status,403,'guard must reject unauthenticated local requests');
  const authHeader={Cookie:`${guard.cookieName}=${guard.token}`};
  assert((await fetch(local,{headers:authHeader,signal:AbortSignal.timeout(5000)})).ok,'guard must allow authenticated local requests');
  console.log('PASS: actual local HTTP guard rejects unauthenticated and permits authenticated requests');
  const process=spawn('cloudflared',['tunnel','--url',local,'--no-autoupdate'],{stdio:['ignore','pipe','pipe']});
  let output='',lastStatus='not reached';
  const close=async()=>{if(process.exitCode===null&&process.signalCode===null){process.kill('SIGTERM');await Promise.race([new Promise(r=>process.once('exit',r)),sleep(3000)]);if(process.exitCode===null&&process.signalCode===null)process.kill('SIGKILL');}};
  try{
    const origin=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Quick Tunnel URL not received')),60000);
      const fail=e=>{clearTimeout(timer);reject(e);};
      process.once('error',fail);process.once('exit',code=>fail(Error('cloudflared exited '+code)));
      const read=buf=>{output=(output+buf.toString()).slice(-24000);const match=output.match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com\b/);if(match){clearTimeout(timer);resolve(match[0]);}};
      process.stdout.on('data',read);process.stderr.on('data',read);
    });
    console.log('Quick Tunnel allocated; checking guarded origin readiness');
    const deadline=Date.now()+90000;
    while(Date.now()<deadline){
      if(process.exitCode!==null||process.signalCode!==null)throw Error('cloudflared exited before origin became usable');
      try{
        const unauth=await fetch(origin+'/',{redirect:'manual',signal:AbortSignal.timeout(5000)});
        lastStatus=`unauth HTTP ${unauth.status}`;
        if(unauth.status===403&&(await unauth.text())==='Test workspace access denied'){
          const auth=await fetch(origin+'/',{headers:authHeader,redirect:'manual',signal:AbortSignal.timeout(5000)});
          lastStatus+=`; auth HTTP ${auth.status}`;
          if(auth.ok){console.log('PASS: temporary HTTPS origin serves authenticated synthetic test only');return {origin,close};}
        }
      }catch(error){lastStatus=String(error?.cause?.code??error.name);}
      await sleep(1000);
    }
    throw Error('Quick Tunnel did not provide guarded HTTPS access ('+lastStatus+')');
  }catch(error){
    // Keep the randomized URL and access cookie out of diagnostic logs.
    console.error('Quick Tunnel diagnostics:',lastStatus,output.replace(/https?:\/\/[^\s"']+/g,'[URL]').replace(/[a-z0-9-]+\.trycloudflare\.com/g,'[HOST]').replaceAll(guard.token,'[TOKEN]').split('\n').slice(-15).join('\n'));
    await close();throw error;
  }
}

// Local guard checks do not create a tunnel or reach any external host.
export function verifyGuard(){
  const g=guardedHandler(()=>false);
  assert(!g.isAllowed(undefined));assert(!g.isAllowed('punchpeer_test=wrong'));
  assert(g.isAllowed(`other=1; ${g.cookieName}=${g.token}`));
  assert(!g.isAllowed(`${g.cookieName}=${g.token}; ${g.cookieName}=wrong`));
  console.log('PASS: test-only access guard rejects missing, incorrect and ambiguous cookies');
}
