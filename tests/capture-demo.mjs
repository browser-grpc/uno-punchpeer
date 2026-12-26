import { spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const out='/artifacts/demo';await mkdir(out,{recursive:true});
function run(cmd,args,env=process.env){
 const result=spawnSync(cmd,args,{stdio:'inherit',env});
 if(result.status!==0)throw Error(cmd+' failed ('+result.status+')');
}
run(process.execPath,['ui-peer-e2e.mjs'],{...process.env,PUNCHPEER_QUICK_TUNNEL:'0',PUNCHPEER_RECORD_DIR:out,PUNCHPEER_ARTIFACTS:out});
const timing=JSON.parse(await readFile(out+'/timing.json','utf8'));
assert(timing.readyAt>0&&timing.finishedAt>timing.readyAt&&timing.pages.length===2,'complete app journey captured');
const journeySeconds=(timing.finishedAt-timing.readyAt)/1000;
assert(journeySeconds<=89,'complete journey must fit the contest window; do not silently trim the ending');
const start=name=>Math.max(0,(timing.readyAt-timing.pages.find(p=>p.name===name).startedAt)/1000-0.4).toFixed(3);
// Trim only boot/loading time. Render both actual browser recordings together,
// synchronized to the same wall clock; no simulated state, slides, or audio.
run('ffmpeg',['-y','-ss',start('desktop'),'-i',out+'/desktop.webm','-ss',start('phone'),'-i',out+'/phone.webm','-filter_complex','[0:v]setsar=1[desk];[1:v]pad=390:900:0:28:color=0x10251f,setsar=1[phone];[desk][phone]hstack=inputs=2:shortest=1[v]','-map','[v]','-t','90','-an','-c:v','libx264','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart',out+'/punchpeer-demo.mp4']);
const probe=spawnSync('ffprobe',['-v','error','-show_entries','format=duration,size','-of','json',out+'/punchpeer-demo.mp4'],{encoding:'utf8'});
assert.equal(probe.status,0,'video must decode');const meta=JSON.parse(probe.stdout).format;const duration=Number(meta.duration);
assert(duration>0&&duration<=90&&duration>=journeySeconds-4,'video must contain the complete synchronized journey within 90 seconds');console.log('Verified demo duration',duration,'seconds, size',meta.size,'bytes');

run(process.execPath,['capture-collage.mjs',out]);
