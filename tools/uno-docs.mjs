const url = 'https://mcp.platform.uno/v1';
let session;
let protocol = '2025-06-18';
async function rpc(message) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type':'application/json', Accept:'application/json, text/event-stream', ...(session ? {'Mcp-Session-Id': session, 'MCP-Protocol-Version': protocol} : {})},
    body: JSON.stringify({jsonrpc:'2.0', ...message}),
    signal: AbortSignal.timeout(30000)
  });
  session = res.headers.get('mcp-session-id') || session;
  if (!res.ok) throw Error(`MCP HTTP ${res.status}: ${(await res.text()).slice(0,300)}`);
  if (message.id === undefined) return;
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const {done,value} = await reader.read();
        buf += decoder.decode(value ?? new Uint8Array(), {stream:!done});
        const lines = buf.split(/\r?\n/); buf = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = JSON.parse(line.slice(5).trim());
          if (data.id === message.id) return data;
        }
        if (done) throw Error('No matching MCP response');
      }
    } finally { await reader.cancel().catch(()=>{}); }
  }
  return res.json();
}
const init = await rpc({id:1, method:'initialize', params:{protocolVersion:protocol, capabilities:{}, clientInfo:{name:'PunchPeer Docker docs tool',version:'0.1.0'}}});
if (init.error) throw Error(JSON.stringify(init.error));
protocol = init.result.protocolVersion;
await rpc({method:'notifications/initialized'});
const result = await rpc({id:2, method:'tools/list', params:{}});
if (result.error) throw Error(JSON.stringify(result.error));
const search = result.result.tools.find(t=>t.name==='uno_platform_docs_search');
if (!search) throw Error('Uno documentation search missing');
console.log(JSON.stringify({server:init.result.serverInfo, tool:search.name, schema:search.inputSchema},null,2));
const properties = search.inputSchema.properties ?? {};
const key = Object.keys(properties).find(k=>properties[k].type==='string' && /query|search|question/i.test(k)) || Object.keys(properties).find(k=>properties[k].type==='string');
if (!key) throw Error('No recognized search argument');
const response = await rpc({id:3,method:'tools/call',params:{name:search.name,arguments:{[key]:'Uno Platform WebAssembly Skia accessible automation IDs and Playwright UI testing XAML text input'}}});
if (response.error || response.result?.isError) throw Error(JSON.stringify(response.error || response.result));
console.log(JSON.stringify(response.result).slice(0,9000));
