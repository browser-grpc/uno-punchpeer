import { spawnSync } from 'node:child_process';
import { stat } from 'node:fs/promises';
import assert from 'node:assert/strict';
const out=process.argv[2]||'/artifacts/demo';
const sources=['punchpeer-desktop.png','punchpeer-mobile.png','punchpeer-history.png','punchpeer-demo-conflict.png'].map(file=>out+'/'+file);
for(const path of sources)assert((await stat(path)).size>0,'missing verified screen: '+path);
// Unmodified app screenshots, with only a neutral margin to separate the four views.
const padding='color=0x10251f';
const graph=`[0:v]pad=1056:932:16:16:${padding}[a];[1:v]pad=422:932:16:44:${padding}[b];[2:v]pad=1056:932:16:16:${padding}[c];[3:v]pad=422:932:16:44:${padding}[d];[a][b]hstack[top];[c][d]hstack[bottom];[top][bottom]vstack[v]`;
const name=out+'/punchpeer-screen-collage.png';
const args=['-y','-loglevel','error',...sources.flatMap(path=>['-i',path]),'-filter_complex',graph,'-map','[v]','-frames:v','1',name];
assert.equal(spawnSync('ffmpeg',args,{stdio:'inherit'}).status,0,'collage generation failed');
const probe=spawnSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','json',name],{encoding:'utf8'});
assert.equal(probe.status,0);assert.deepEqual(JSON.parse(probe.stdout).streams[0],{width:1478,height:1864});
console.log('Verified screen collage 1478×1864, four actual app views.');
