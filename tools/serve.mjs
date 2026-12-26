import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, relative, extname, sep } from 'node:path';
const root = resolve(process.env.SITE_ROOT || '/site');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.map':'application/json'};
export function startSite(port=Number(process.env.PORT || 8080),host=process.env.HOST || '0.0.0.0', signal=null) {
  const server = createServer(async(req,res)=>{
    try {
      if (signal && await signal(req,res)) return;
      if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405);return res.end();}
      const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      let path = resolve(root, '.'+pathname);
      const rel = relative(root,path);
      if (rel==='..'||rel.startsWith('..'+sep)) {res.writeHead(403);return res.end();}
      const info=await stat(path);
      if(info.isDirectory()) path=resolve(path,'index.html');
      const bytes=await readFile(path);
      res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'no-store'});
      res.end(req.method==='HEAD'?undefined:bytes);
    } catch {res.writeHead(404);res.end('Not found');}
  });
  return new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,host,()=>resolve(server));
  });
}
if (process.argv[1]?.endsWith('serve.mjs')) {
  const server=await startSite();
  console.log(`PunchPeer listening on ${server.address().port}`);
}
