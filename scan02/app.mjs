import {ReconstructionPipeline} from './pipeline.mjs';
import {Viewer} from './viewer.mjs';import {drawFrame,vertexCoverage,ringData,drawRing,camCenter,drawLive} from './overlay.mjs';import {LiveLocator} from './locate.mjs';
import {toPLY} from './stereo.mjs';
import {makeFixture} from './fixture.mjs';
import {mayStart,shouldRun,currentResult} from './state.mjs';
import {zipSync,strToU8} from './vendor/fflate/browser.js';
import {RELEASE,CAPTURE_LIMIT,BROWSER_LIMIT,browserPreviewAllowed} from './config.mjs';
import {wireDesktop} from './desktop-viewer.mjs';
import {captureZip} from './capture-zip.mjs';
import {saveModel} from './model-library.mjs';
const $=id=>document.getElementById(id),video=$('video');
let viewer;
try {
    viewer = new Viewer($('view'));
} catch {
    viewer = null;
}let loc=null,locTimer=null,locBusy=false,lastLoc=null,locFails=0,locAt=0,noFull=false,busySparse=false;const FULL_MAX=1280;let selFrame=0,ovModel=true,ring=null,nextId=0,liveOn=false,fullSize=null,userBuild=false;let pipeline=new ReconstructionPipeline(),frames=[],stream=null,capturing=false,busy=false,loading=false,opening=false,ready=false,calibrated=false,allowCompute=true,epoch=0,lastAttempt=0,result=null,metric=1,distance=null,abort=null,timer=null,frameSize=null,previous=null,source='camera';
const log=t=>{$('log').textContent=($('log').textContent+'\n'+t).slice(-16000);};
const status=t=>{$('status').textContent=t;};
const REC={t0:performance.now(),events:[],snaps:[]};const rec=(type,data={})=>{REC.events.push({t:Math.round(performance.now()-REC.t0),type,...data});if(REC.events.length>1500)REC.events.splice(0,300);};let lastCap='',buildStartAt=0;
let savingScan = false, savedScan = null;
const libraryLinks = document.querySelectorAll('[data-library-link]');
function refreshScanSave() {
    const button = $('saveScan');
    const available = result && result.source !== 'synthetic-known-depth' &&
        (result.mesh.faces.length || result.reconstruction.points.length);
    const saved = savedScan?.result === result && savedScan?.scale === metric;
    button.disabled = !available || busy || savingScan || saved;
    button.textContent = savingScan ? 'กำลังบันทึก…' : saved ? 'เก็บแล้ว' : 'เก็บในผลสแกน';
    for (const link of libraryLinks) link.target = frames.length ? '_blank' : '_self';
}
function mixedAspect() {
    const first = frames[0]?.aspect;
    return frames.some(frame => Math.abs(frame.aspect - first) > .02);
}
function refresh(){refreshScanSave();const count=frames.length;$('count').textContent=`${count} / ${CAPTURE_LIMIT} ภาพ`;$('thumbCount').textContent=count;$('shutter').disabled=!stream||loading||opening;$('shutter').classList.toggle('rec',capturing&&rateMode()!=='manual');$('open').disabled=capturing||loading||opening||!!stream;$('build').classList.toggle('ready',count>=8&&!loading&&!opening);$('build').disabled=loading||opening;$('galleryBtn').disabled=!count;$('test').disabled=busy||loading||opening||!ready;$('files').disabled=busy||loading||opening;$('importPhotos').disabled=$('files').disabled;$('roi').disabled=busy||loading;$('quality').disabled=busy||loading;$('deshade').disabled=busy||loading;$('photos').disabled=!count||loading;$('ply').disabled=!result?.mesh.faces.length;$('report').disabled=!result;$('measure').disabled=!result?.mesh.faces.length||busy;$('progress').hidden=!busy;$('retry').disabled=count<8||busy||loading;$('retry2').disabled=$('retry').disabled;$('cancel').disabled=!busy;$('app').dataset.busy=busy?'1':'0';const free=!busy&&!capturing&&!loading&&count>0;$('ovDel').disabled=!free;$('ovBefore').disabled=!free||selFrame<1;$('ovUnused').disabled=!free||!unusedSet().size;}
async function confirmNew(message,yes='เริ่มชิ้นใหม่',no='เก็บงานเดิม'){if(!frames.length)return true;const dialog=$('confirm');$('confirmText').textContent=message;$('confirmYes').textContent=yes;$('confirmNo').textContent=no;return new Promise(resolve=>{const close=value=>{dialog.close();dialog.oncancel=null;resolve(value);};$('confirmYes').onclick=()=>close(true);$('confirmNo').onclick=()=>close(false);dialog.oncancel=e=>{e.preventDefault();close(false);};dialog.showModal();});}
function save(name,data,type='application/octet-stream'){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
async function canvasBlob(c){return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('บันทึกภาพไม่ได้')),'image/jpeg',.92));}
function addFrame(blob,canvas,full,original=null,extension='.jpg'){const name=`f${String(nextId++).padStart(5,'0')}.jpg`;const t=document.createElement('canvas');t.width=160;t.height=Math.round(160*canvas.height/canvas.width);t.getContext('2d').drawImage(canvas,0,0,t.width,t.height);frames.push({name,data:blob,full,original,extension,aspect:canvas.width/canvas.height,thumb:t.toDataURL('image/jpeg',.6)});renderThumbs();refresh();}
function renderThumbs(){const box=$('thumbs');box.replaceChildren();const lt=$('lastThumb');if(frames.length){lt.src=frames[frames.length-1].thumb;lt.hidden=false;}else{lt.removeAttribute('src');lt.hidden=true;}frames.forEach((f,k)=>{const im=new Image();im.src=f.thumb;im.alt=`ภาพที่ ${k+1}`;im.dataset.i=k;im.onclick=()=>showFrame(k);box.append(im);});markThumbs();}
function markThumbs(){const regs=result?.reconstruction.images;[...$('thumbs').children].forEach((t,k)=>{t.classList.toggle('sel',k===selFrame);t.classList.toggle('unused',!!regs&&k<regs.length&&!regs[k].registered);});}
function pauseCapture(){capturing=false;clearTimeout(timer);timer=null;refresh();}
function beginCapture(){if(!stream||capturing||loading||opening||frames.length>=CAPTURE_LIMIT)return false;capturing=true;allowCompute=true;userBuild=false;source='camera';refresh();return true;}
function reset(){userBuild=false;closeGallery();showPage('cam');noFull=false;epoch++;abort?.abort();abort=null;clearTimeout(timer);capturing=false;busy=false;loading=false;lastAttempt=0;frames=[];nextId=0;result=null;savedScan=null;previous=null;metric=1;calibrated=false;allowCompute=true;distance=null;frameSize=null;fullSize=null;source='camera';pipeline=new ReconstructionPipeline();$('thumbs').replaceChildren();ring=null;selFrame=0;clearOverlay();$('empty').style.display='grid';$('stats').textContent='ยังไม่มีผลการสร้างโมเดล';$('revision').textContent='รอภาพ';$('error').textContent='';$('scaleInfo').textContent='ยังไม่มีสเกลอ้างอิง ระยะในโมเดลไม่ใช่เมตร';$('scale').disabled=true;viewer?.set({mesh:{vertices:new Float32Array(),colors:new Uint8Array(),faces:new Uint32Array()},reconstruction:{points:[]}});status('พร้อมเก็บภาพชิ้นใหม่');refresh();}
async function schedule(force=false){if(!ready||!viewer||frames.length>BROWSER_LIMIT||mixedAspect())return;const live=capturing&&liveOn&&!force,la=(result?.sparseOnly&&!capturing)?0:lastAttempt;if((!live&&!userBuild)||!allowCompute||!shouldRun({busy,loading,count:frames.length,lastAttempt:la,force,min:live?6:8,step:live?3:4}))return;
 const token=epoch,snapshot=frames.slice(),engine=pipeline;lastAttempt=snapshot.length;busy=true;busySparse=live;buildStartAt=performance.now();rec('build-start',{frames:snapshot.length,sparse:live,quality:$('quality').value});if(!live)loc?.sleep();abort=new AbortController();const controller=abort;let timedOut=false;const timeout=setTimeout(()=>{timedOut=true;controller.abort();},1800000);$('error').textContent='';refresh();
 try{const r=await engine.run(snapshot,{signal:controller.signal,sparseOnly:live,roi:Number($('roi').value)/100,quality:$('quality').value,deshade:$('deshade').checked,onProgress:t=>{if(token===epoch)status(t);},onLog:t=>{if(token===epoch)log(t);}});if(!currentResult(token,epoch))return;result={...r,source};rec('build-done',{sparse:!!r.sparseOnly,frames:r.frameCount,registered:r.registered,points:r.reconstruction.points.length,faces:r.mesh.stats.faces,sec:r.seconds});metric=1;calibrated=false;distance=null;$('scale').disabled=true;$('scaleInfo').textContent='โมเดลรอบใหม่ — ยังไม่มีสเกลอ้างอิง ระยะไม่ใช่เมตร';viewer.set(r);afterResult(r);$('empty').style.display='none';$('revision').textContent=`จาก ${r.frameCount} ภาพ`;$('stats').textContent=`จับคู่ ${r.registered}/${r.frameCount} มุม · ${r.reconstruction.points.length.toLocaleString()} จุด · ${r.mesh.stats.faces.toLocaleString()} สามเหลี่ยมผิว`;
 if(r.sparseOnly){viewer.setMode('points');noFull=false;status(`จุด 3 มิติสด ${r.reconstruction.points.length.toLocaleString()} จุด จาก ${r.frameCount} ภาพ — เก็บภาพต่อ แล้วกดหยุดเพื่อสร้างผิวเต็ม`);}else if(r.mesh.stats.faces<20){viewer.setMode('points');$('error').textContent='สร้างจุด 3 มิติได้ แต่ผิวโมเดลยังไม่เพียงพอ ลองเปลี่ยนมุมเพิ่มโดยให้ภาพซ้อนกันมากขึ้น';status('ได้เฉพาะจุด 3 มิติ ยังไม่ใช่ผิวโมเดลที่พร้อมใช้งาน');}else{viewer.setMode('surface');status(`สร้างผิวโมเดลแล้วจาก ${r.frameCount} ภาพ${capturing?' — เก็บภาพต่อเพื่อเพิ่มมุมได้':''}`);}
 log(JSON.stringify({time:r.generatedAt,quality:r.quality,deshade:r.deshade,seconds:r.seconds,source,frames:r.frameCount,registered:r.registered,sparse:r.reconstruction.points.length,...r.mesh.stats}));
 }catch(e){if(token!==epoch)return;rec('build-fail',{sparse:live,msg:String(e&&e.message||e).slice(0,160)});if(!live)noFull=true;if(e.name==='AbortError')allowCompute=false;if(live&&e.name!=='AbortError'){$('error').textContent='';status('ยังเชื่อมภาพไม่พอสำหรับจุดสด — เก็บภาพต่อ ขยับช้า ๆ ให้ภาพซ้อนกันมาก');}else{$('error').textContent=e.name==='AbortError'?(timedOut?'เกินเวลาคำนวณ 30 นาที':'ผู้ใช้หยุดคำนวณ')+' — ภาพยังอยู่ สามารถลองใหม่หรือดาวน์โหลดเก็บไว้':e.message;status(result?'รอบใหม่ยังไม่สำเร็จ — แสดงโมเดลรอบก่อน':'ยังสร้างโมเดลไม่สำเร็จ');}log(String(e));}
 finally{clearTimeout(timeout);if(token===epoch){busy=false;refresh();if((frames.length>lastAttempt&&(!capturing||(liveOn&&frames.length-lastAttempt>=3)))||(result?.sparseOnly&&!capturing&&!noFull))schedule(!capturing);}}
}
function quality(c){const t=document.createElement('canvas');t.width=80;t.height=60;const ctx=t.getContext('2d');ctx.drawImage(c,0,0,80,60);const d=ctx.getImageData(0,0,80,60).data,g=new Float32Array(4800);let mean=0,lap=0,diff=0,sat=0;for(let i=0;i<g.length;i++){g[i]=(d[4*i]+d[4*i+1]+d[4*i+2])/3;mean+=g[i];if(g[i]>=248)sat++;if(previous)diff+=Math.abs(g[i]-previous[i]);}for(let y=1;y<59;y++)for(let x=1;x<79;x++){const i=y*80+x,v=4*g[i]-g[i-1]-g[i+1]-g[i-80]-g[i+80];lap+=v*v;}return {g,sat:sat/4800,mean:mean/4800,sharp:lap/(58*78),diff:diff/4800};}
const rateMode=()=>$('rate').value,rateMs=()=>rateMode()==='fast'?800:1700;
async function capture(manual=false){if(!capturing)return;const token=epoch;try{if(video.readyState<2){if(rateMode()!=='manual')timer=setTimeout(capture,500);else $('captureHint').textContent='กล้องยังไม่พร้อม รอสักครู่แล้วกดถ่ายอีกครั้ง';return;}const ratio=video.videoWidth/video.videoHeight;if(frameSize&&Math.abs(ratio-frameSize[0]/frameSize[1])>.02){$('error').textContent='แนวกล้องเปลี่ยนแล้ว กรุณาถือแนวเดิมหรือเริ่มชิ้นใหม่ เพื่อไม่ให้ภาพยืดผิดสัดส่วน';pauseCapture();return;}if(!frameSize){const s=480/Math.max(video.videoWidth,video.videoHeight);frameSize=[Math.round(video.videoWidth*s),Math.round(video.videoHeight*s)];}if(!fullSize){const fs=Math.min(1,FULL_MAX/Math.max(video.videoWidth,video.videoHeight));fullSize=[Math.round(video.videoWidth*fs),Math.round(video.videoHeight*fs)];}const c=document.createElement('canvas');[c.width,c.height]=frameSize;c.getContext('2d').drawImage(video,0,0,c.width,c.height);const fc=document.createElement('canvas');[fc.width,fc.height]=fullSize;fc.getContext('2d').drawImage(video,0,0,fc.width,fc.height);const q=quality(c);if(q.mean<22||q.mean>240||q.sharp<45){lastCap='ไม่ผ่าน: '+(q.mean<22?'มืด':q.mean>240?'สว่างเกิน':'เบลอ/ไร้ลวดลาย');rec('reject',{why:'quality',mean:+q.mean.toFixed(0),sharp:+q.sharp.toFixed(1)});$('captureHint').textContent='ภาพมืด สว่าง หรือเบลอเกินไป — ถือให้นิ่งชั่วครู่และเพิ่มแสง';}else if(previous&&q.diff<4&&rateMode()!=='manual'){lastCap='ซ้ำภาพเดิม';rec('reject',{why:'same',diff:+q.diff.toFixed(1)});$('captureHint').textContent='ภาพยังคล้ายเดิม ขยับตำแหน่งกล้องช้า ๆ รอบวัตถุ';}else{const blob=await canvasBlob(c),fullBlob=await canvasBlob(fc);if(token!==epoch||(!capturing&&!manual))return;previous=q.g;addFrame(blob,c,fullBlob);if(!capturing)schedule(true);   /* a picture tapped just before 'stop' is still saved and included */lastCap='ok';rec('frame',{n:frames.length,mean:+q.mean.toFixed(0),sharp:+q.sharp.toFixed(1),diff:+q.diff.toFixed(1),sat:+q.sat.toFixed(3)});$('captureHint').textContent=q.sat>.04?'เก็บภาพแล้ว แต่มีแสงจ้าหรือแสงสะท้อนมาก ลองเปลี่ยนมุมหรือใช้แสงนุ่ม เพราะแสงสะท้อนเลื่อนตามมุมกล้องและทำให้จับคู่ภาพยาก':`ภาพที่ ${frames.length} — ขยับไปมุมถัดไป ให้ภาพซ้อนกันราว 70%${frames.length<8?` (ต้องการอีก ${8-frames.length} ภาพ)`:' · พร้อมกด “สร้าง 3 มิติ” แล้ว'}`;if(liveOn)schedule();}if(frames.length>=CAPTURE_LIMIT){pauseCapture();$('captureHint').textContent='ครบจำนวนภาพแล้ว ดาวน์โหลดชุดภาพ ZIP เพื่อประมวลผลบนคอมพิวเตอร์';return;}}catch(e){if(token!==epoch)return;$('error').textContent=e.message;pauseCapture();return;}if(capturing&&token===epoch&&rateMode()!=='manual')timer=setTimeout(capture,rateMs());}
$('open').onclick=async()=>{if(opening||capturing||stream)return;opening=true;const token=epoch;refresh();try{const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:960}},audio:false});if(token!==epoch){next.getTracks().forEach(t=>t.stop());return;}stream?.getTracks().forEach(t=>t.stop());stream=next;video.srcObject=stream;await video.play();$('cameraEmpty').style.display='none';rec('camera',{video:[video.videoWidth,video.videoHeight]});$('frame').style.display='block';status('กล้องพร้อม — กดปุ่มกลมเพื่อถ่ายรอบวัตถุ');$('captureHint').textContent='ถ่ายรอบวัตถุจากหลายมุม อย่างน้อย 8 ภาพ ให้ภาพซ้อนกันราว 70%';if(loc?.ready)locSchedule(500);}catch(e){if(token===epoch)$('error').textContent=`เปิดกล้องไม่ได้: ${e.message}\nเปิดลิงก์ใน Safari โดยตรงและอนุญาตใช้กล้อง`;}finally{opening=false;refresh();}};
$('reset').onclick=async()=>{if(!await confirmNew('เริ่มชิ้นใหม่และล้างภาพในหน้านี้? ควรดาวน์โหลดงานเดิมก่อน'))return;reset();};
$('retry').onclick=()=>{if(busy||capturing||loading||frames.length<8)return;noFull=false;lastAttempt=0;allowCompute=true;schedule(true);};$('cancel').onclick=()=>{allowCompute=false;capturing=false;clearTimeout(timer);abort?.abort();refresh();};
$('roi').oninput=()=>{const v=Number($('roi').value);$('roiValue').textContent=`${v}%`;$('frame').style.inset=`${(100-v)/2}%`;if(result)status('ขอบเขตเปลี่ยนแล้ว กดคำนวณชุดภาพนี้อีกครั้งเพื่ออัปเดตโมเดล');};
$('surface').onclick=()=>viewer.setMode('surface');$('points').onclick=()=>viewer.setMode('points');$('fit').onclick=()=>viewer.fit();$('cover').onclick=()=>viewer.setMode('cover');$('ovDel').onclick=()=>dropFrames(new Set([selFrame]));$('ovBefore').onclick=()=>dropFrames(new Set(frames.map((f,k)=>k).filter(k=>k<selFrame)));$('ovUnused').onclick=()=>dropFrames(unusedSet());$('ovPrev').onclick=()=>showFrame(selFrame-1);$('ovNext').onclick=()=>showFrame(selFrame+1);$('ovModel').onclick=()=>{ovModel=!ovModel;$('ovModel').textContent=ovModel?'ซ่อนโมเดล':'ทับด้วยโมเดล';showFrame(selFrame);};
$('measure').onclick=()=>{viewer.clearSelection();viewer.setMode('surface');viewer.measure=true;$('scaleInfo').textContent='แตะ 2 จุดบนผิวโมเดลที่ทราบระยะจริง';};viewer.onDistance=d=>{distance=d;$('scale').disabled=!(d>0);$('scaleInfo').textContent='เลือกครบแล้ว ใส่ระยะจริงระหว่าง 2 จุด แล้วกดใช้ขนาดนี้';};
$('scale').onclick=()=>{const value=Number($('length').value);if(!(distance>0&&value>0&&Number.isFinite(value)))return;metric=value/distance;calibrated=true;$('scaleInfo').textContent=`ตั้งสเกลจากระยะ ${value} เมตรแล้ว ใช้กับโมเดลรอบนี้เท่านั้น`;refreshScanSave();};
$('ply').onclick=()=>{if(result?.mesh.faces.length)save('object-surface.ply',toPLY(result.mesh,metric,calibrated),'text/plain');};
$('saveScan').onclick = async () => {
    if ($('saveScan').disabled) return;
    const snapshot = result;
    const scale = metric;
    savingScan = true;
    refreshScanSave();
    try {
        const hasSurface = snapshot.mesh.faces.length > 0;
        const points = snapshot.reconstruction.points;
        const geometry = hasSurface ? snapshot.mesh : {
            vertices: Float32Array.from(points.flatMap(point => Array.from(point.xyz))),
            colors: Uint8Array.from(points.flatMap(point => Array.from(point.color))),
            faces: new Uint32Array()
        };
        const stamp = snapshot.generatedAt.replaceAll(':', '-').slice(0, 19);
        const name = `slopescan-${hasSurface ? 'surface' : 'points'}-${stamp}.ply`;
        const file = new File([toPLY(geometry, scale, calibrated)], name, {type: 'text/plain'});
        await saveModel(file, 'ply');
        savedScan = {result: snapshot, scale};
        toast('บันทึกแล้ว เปิดดูได้จากหน้าผลสแกน');
    } catch (error) {
        toast(`บันทึกโมเดลไม่ได้ · ${error.message}`);
    } finally {
        savingScan = false;
        refreshScanSave();
    }
};
$('report').onclick=()=>{if(result)save('reconstruction-info.json',JSON.stringify({version:'0.2',source:result.source,generatedAt:result.generatedAt,frames:result.frameCount,registered:result.registered,sparsePoints:result.reconstruction.points.length,surface:result.mesh.stats,scale:metric,scaleVerified:false,units:calibrated?'user-calibrated meters':'relative',notes:'Multi-view image matching. Holes are unobserved or rejected. Not an engineering measurement.'},null,2),'application/json');};
async function exportPhotos(onProgress) {
    if (source === 'synthetic-known-depth') throw Error('ชุดทดสอบจำลองไม่สามารถใช้เป็นข้อมูลสำรวจได้');
    const archive = await captureZip(frames.slice(), onProgress);
    save('slopescan-images.zip', archive, 'application/zip');
}
$('photos').onclick = async () => {
    try {
        await exportPhotos();
    } catch (error) {
        toast(error.message);
    }
};
$('importPhotos').onclick = () => $('files').click();
$('files').onchange = async event => {
    const files = Array.from(event.target.files).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, {numeric: true}));
    event.target.value = '';
    if (!files.length) return;
    if (files.length > CAPTURE_LIMIT) {
        toast(`เลือกได้สูงสุด ${CAPTURE_LIMIT} ภาพต่อชุด`);
        return;
    }
    if (files.some(file => !/\.(jpg|jpeg|png)$/i.test(file.name))) {
        toast('เลือกไฟล์ JPG หรือ PNG');
        return;
    }
    if (!await confirmNew('แทนภาพในหน้านี้ด้วยชุดภาพที่เลือก?')) return;
    reset();
    loading = true;
    source = 'import';
    const token = epoch;
    refresh();
    const rejected = [];
    try {
        for (const file of files) {
            try {
                const bitmap = await createImageBitmap(file);
                const canvas = document.createElement('canvas');
                try {
                    const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
                    canvas.width = Math.round(bitmap.width * scale);
                    canvas.height = Math.round(bitmap.height * scale);
                    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                } finally {
                    bitmap.close();
                }
                const preview = await canvasBlob(canvas);
                if (token !== epoch) return;
                addFrame(preview, canvas, null, file, /\.png$/i.test(file.name) ? '.png' : '.jpg');
            } catch {
                rejected.push(file.name);
            }
        }
    } finally {
        if (token === epoch) {
            loading = false;
            refresh();
            const guidance = browserPreviewAllowed(frames.length, mixedAspect())
                ? 'ทดลองสร้าง 3 มิติ หรือประมวลผลบนคอมพิวเตอร์'
                : 'ใช้เมนูประมวลผลบนคอมพิวเตอร์เพื่อดาวน์โหลด ZIP';
            status(`นำเข้า ${frames.length} ภาพ${rejected.length ? ` · อ่านไม่ได้ ${rejected.length} ภาพ` : ''} · ${guidance}`);
        }
    }
};
$('test').onclick=async()=>{if(!await confirmNew('แทนภาพปัจจุบันด้วยภาพจำลองเพื่อทดสอบ?'))return;reset();source='synthetic-known-depth';loading=true;const token=epoch;refresh();status('กำลังสร้างภาพจำลองใหม่ 9 มุม');try{const fixture=makeFixture({width:480,height:360,count:9});for(const im of fixture.images){const c=document.createElement('canvas');c.width=im.width;c.height=im.height;c.getContext('2d').putImageData(new ImageData(im.data,im.width,im.height),0,0);const b=await canvasBlob(c);if(token!==epoch)return;addFrame(b,c);}}catch(e){if(token===epoch)$('error').textContent=e.message;}finally{if(token===epoch){loading=false;refresh();startBuild();}}};
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(capturing)pauseCapture();}else if(stream&&stream.getVideoTracks().every(t=>t.readyState==='ended')){stream=null;video.srcObject=null;$('cameraEmpty').style.display='grid';$('frame').style.display='none';status('กล้องหยุดทำงาน กด “เปิดกล้องหลัง” ใหม่');refresh();}});window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});window.addEventListener('pagehide',()=>{stream?.getTracks().forEach(t=>t.stop());abort?.abort();});
try{if(!globalThis.Worker||!globalThis.WebAssembly||!globalThis.OffscreenCanvas)throw Error('เบราว์เซอร์ยังไม่รองรับการคำนวณนี้ กรุณาใช้ Safari หรือ Chrome รุ่นล่าสุด');ready=true;status('พร้อมสร้างโมเดล — เปิดกล้องหรือเลือกชุดภาพ');}catch(e){$('error').textContent=e.message;status('อุปกรณ์ยังไม่พร้อมคำนวณโมเดล');}refresh();

function clearOverlay(){locClear();$('unusedInfo').textContent='';$('ovCard').hidden=true;$('ovInfo').textContent='';$('ringHint').textContent='';$('covInfo').textContent='';$('liveRing').hidden=true;drawRing($('ring'),null);}
async function showFrame(i){
 if(!frames.length)return;
 selFrame=Math.max(0,Math.min(frames.length-1,i));
 const token=epoch,bmp=await createImageBitmap(frames[selFrame].data);
 if(token!==epoch){bmp.close();return;}
 const r=result?.reconstruction,info=drawFrame($('ovCanvas'),bmp,result,selFrame,{roi:Number($('roi').value)/100,showModel:ovModel});
 bmp.close();
 markThumbs();
 $('ovCard').hidden=false;
 let msg=`ภาพที่ ${selFrame+1} / ${frames.length}`;
 if(!result)msg+=' · ยังไม่มีผลคำนวณ';
 else if(selFrame>=r.images.length)msg+=' · เก็บหลังรอบคำนวณล่าสุด ยังไม่ถูกนำมาใช้';
 else if(!info.registered)msg+=' · ระบบจับคู่ภาพนี้ไม่ได้ จึงไม่ถูกใช้สร้างโมเดล ลองถ่ายซ้ำช่วงนี้ให้ซ้อนกับภาพข้างเคียงมากขึ้น';
 else if(result.sparseOnly)msg+=' · จุด 3 มิติสด (ผิวโมเดลสร้างเมื่อกดหยุดเก็บภาพ)';
 else if(info.coverage!=null)msg+=ovModel?` · โมเดลครอบคลุม ${Math.round(info.coverage*100)}% ของกรอบวัตถุ`:' · ภาพเดิม';
 $('ovInfo').textContent=msg;
}
function afterResult(r){
 try{
  ring=ringData(r);drawRing($('ring'),ring);drawRing($('liveRing'),ring);$('liveRing').hidden=!ring;locSetModel(r);
  $('ringHint').textContent=ring?ring.hints.join(' · ')+' (0° = จุดเริ่มสแกน เพิ่มขึ้นตามทิศที่เดิน เหมาะกับการเดินรอบวัตถุ)':'ภาพที่จับคู่ได้ยังน้อยเกินกว่าจะสรุปว่ามุมไหนยังขาด';
  const counts=vertexCoverage(r);
  viewer.setCoverage(counts,r.reconstruction.images.filter(p=>p.registered).map(p=>camCenter(p)));
  const n=counts.length||1,pc=k=>Math.round(100*counts.filter(v=>k===3?v>=3:v===k).length/n);
  $('covInfo').textContent=counts.length?`ปุ่ม “ความครอบคลุม”: เขียว = เห็นจาก ≥3 ภาพ (${pc(3)}%) · ส้ม = 2 ภาพ (${pc(2)}%) · แดง = ภาพเดียว (${pc(1)}%) ยิ่งหลายภาพโมเดลยิ่งน่าเชื่อถือ`:'';
  const un=unusedSet().size;$('unusedInfo').textContent=un?`มี ${un} ภาพที่ระบบจับคู่ไม่ได้ (กรอบแดงในแถบภาพย่อ) มักเป็นภาพคนละฉากหรือขยับกล้องเร็วเกินไป ลบภาพเหล่านี้แล้วคำนวณใหม่ได้ด้วยปุ่ม “ลบภาพที่ไม่ถูกใช้”`:'';refresh();
  let last=0;r.reconstruction.images.forEach((p,k)=>{if(p.registered)last=k;});
  showFrame(selFrame>0&&selFrame<r.reconstruction.images.length?selFrame:last);
 }catch(e){log('overlay: '+e);}
}
function unusedSet(){const regs=result?.reconstruction.images,out=new Set();if(regs)regs.forEach((p,k)=>{if(!p.registered&&k<frames.length)out.add(k);});return out;}
function dropFrames(drop){
 if(busy||capturing||loading||!drop.size)return;
 frames=frames.filter((f,k)=>!drop.has(k));
 if(!frames.length){reset();return;}
 epoch++;result=null;lastAttempt=0;allowCompute=true;previous=null;metric=1;calibrated=false;distance=null;locClear();
 selFrame=Math.min(selFrame,frames.length-1);
 viewer?.set({mesh:{vertices:new Float32Array(),colors:new Uint8Array(),faces:new Uint32Array()},reconstruction:{points:[]}});
 $('empty').style.display='grid';$('stats').textContent='ยังไม่มีผลการสร้างโมเดล';$('revision').textContent='รอภาพ';$('error').textContent='';$('covInfo').textContent='';$('unusedInfo').textContent='';$('ringHint').textContent='';$('liveRing').hidden=true;drawRing($('ring'),null);ring=null;
 $('scale').disabled=true;$('scaleInfo').textContent='ยังไม่มีสเกลอ้างอิง ระยะในโมเดลไม่ใช่เมตร';
 renderThumbs();refresh();showFrame(selFrame);
 userBuild=false;status(`เหลือ ${frames.length} ภาพ${frames.length>=8?' — กด “สร้าง 3 มิติ” เมื่อพร้อม':' ต้องมีอย่างน้อย 8 ภาพจึงจะสร้างโมเดล'}`);
}
$('liveBuild').onchange=()=>{liveOn=$('liveBuild').checked;if(liveOn&&capturing)schedule();};
// one bar that stays at the top of the screen: what the system is doing now, or what went wrong
(function(){const bar=$('bar'),text=$('barText'),prog=$('barProg');let hideT,armed=false,prev='';const sync=()=>{const e=$('error').textContent.trim(),st=$('status').textContent.trim(),msg=e?'⚠ '+e.split(String.fromCharCode(10))[0]:st,changed=msg!==prev,pv=!$('progress').hidden;prev=msg;if(changed||e||pv)text.textContent=msg;{const k=msg.replace(/[0-9]+/g,'#');if(k!==sync.last){sync.last=k;rec('bar',{text:msg.slice(0,160)});}}bar.classList.toggle('err',!!e);prog.hidden=!pv;
 if(!msg){bar.hidden=true;armed=false;}else if(e||pv){bar.hidden=false;clearTimeout(hideT);armed=false;}else if(changed||!armed){bar.hidden=false;clearTimeout(hideT);armed=true;hideT=setTimeout(()=>{bar.hidden=true;},5000);}
 const t=$('emptyTitle');if(t)t.textContent=e?'⚠ สร้างโมเดลไม่สำเร็จ':$('app').dataset.busy==='1'?'กำลังสร้างโมเดล 3 มิติ':'ยังไม่มีโมเดล';};
 const mo=new MutationObserver(sync);mo.observe($('status'),{childList:true,characterData:true,subtree:true});mo.observe($('error'),{childList:true,characterData:true,subtree:true});mo.observe($('progress'),{attributes:true,attributeFilter:['hidden']});mo.observe($('app'),{attributes:true,attributeFilter:['data-busy']});sync();window.__toast=t=>{text.textContent=t;bar.classList.remove('err');bar.hidden=false;clearTimeout(hideT);armed=true;hideT=setTimeout(()=>{bar.hidden=true;},4500);};})();
// ---- live overlay: the model built so far, drawn over the camera picture ----
function locClear(){clearTimeout(locTimer);locTimer=null;lastLoc=null;locFails=0;loc?.clearModel();const c=$('liveOv');c.getContext('2d').clearRect(0,0,c.width,c.height);$('liveOvInfo').textContent='';}
async function locSetModel(r){
 try{if(!loc){if(!globalThis.OffscreenCanvas)return;loc=new LiveLocator();}
  const ok=await loc.setModel(r,pipeline,frames);if(result?.generatedAt!==r.generatedAt)return;
  if(ok){log(`live locator: ${loc.points} descriptors`);locFails=0;locSchedule(300);}else $('liveOvInfo').textContent='โมเดลยังมีจุดน้อยเกินไปที่จะใช้ทับภาพกล้อง';
 }catch(e){log('locator: '+e);}
}
function locSchedule(ms=1200){clearTimeout(locTimer);locTimer=setTimeout(locTick,ms);}
async function locTick(){
 const on=$('liveOvOn').checked;
 if(!loc?.ready||!result||!stream||!on){if(!on){const c=$('liveOv');c.getContext('2d').clearRect(0,0,c.width,c.height);$('liveOvInfo').textContent='';}return;}
 if((busy&&!busySparse)||loading||document.hidden||video.readyState<2||locBusy||$('app').dataset.page!=='cam'){locSchedule(1500);return;}   // a light live round runs beside the locator; the full surface build does not
 locBusy=true;const token=epoch,gen=result.generatedAt;
 try{
  const r=await loc.locate(video);if(token!==epoch||result?.generatedAt!==gen)return;
  lastLoc=r;rec('locate',{ok:!!r.ok,why:r.reason,m:r.matches,inl:r.inliers,ms:r.totalMs,ext:r.extractMs,kp:r.features});
  if(r.ok&&r.modelGen!==result.generatedAt){locSchedule(300);return;}   // pose belongs to the previous build: its coordinates differ, do not draw it on the new points
  if(r.ok){locFails=0;locAt=Date.now();const cov=drawLive($('liveOv'),result,{R:r.R,t:r.t},{roi:Number($('roi').value)/100,mode:$('liveMode').value});
   const cc=camCenter({R:r.R,t:r.t});if(ring?.where)drawRing($('liveRing'),ring,ring.where(cc));
   $('liveOvInfo').textContent=`${$('liveMode').value==='points'?'จุด 3 มิติทับบนภาพกล้อง · ช่องส้ม = ยังไม่มีจุด ควรเดินไปถ่ายตรงนั้น':'ทับโมเดลบนภาพกล้อง · เขียว = มีโมเดลแล้ว · ส้ม = ยังไม่มี'}${cov!=null?` · ครอบคลุม ${Math.round(cov*100)}% ของกรอบ`:''} (${r.inliers} จุดอ้างอิง, ${r.totalMs} ms)`;}
  else{locFails++;if(locFails>=2){const c=$('liveOv');c.getContext('2d').clearRect(0,0,c.width,c.height);if(ring)drawRing($('liveRing'),ring);}
   $('liveOvInfo').textContent=r.reason==='model-changed'?'':`หาตำแหน่งกล้องจากโมเดลเดิมไม่ได้ (${locReason(r.reason)}) — หันให้เห็นส่วนที่สแกนไปแล้วบางส่วน`;}
 }catch(e){if(!/asleep/.test(String(e))){locFails++;log('locate: '+e);}}
 finally{locBusy=false;if(token===epoch)locSchedule(lastLoc?.ok?700:1800);}
}
const locReason=k=>({'few-features':'ภาพมีลวดลายน้อย','few-matches':'ภาพไม่ตรงกับส่วนที่สแกน','no-consensus':'ภาพไม่ตรงกับส่วนที่สแกน','refine-failed':'ไม่แน่นอนพอ','no-model':'ยังไม่มีโมเดล'}[k]||k);
setInterval(()=>{if(lastLoc?.ok&&locAt&&Date.now()-locAt>4000){const c=$('liveOv');c.getContext('2d').clearRect(0,0,c.width,c.height);if(ring)drawRing($('liveRing'),ring);}},700);
let pendingShots=0;
function shootNow(){if(!capturing)return;if(pendingShots>=4){$('captureHint').textContent='รอสักครู่ กำลังบันทึกภาพก่อนหน้า';return;}pendingShots++;flash();$('captureHint').textContent='ถ่ายแล้ว กำลังบันทึกภาพ…';capture(true).finally(()=>{pendingShots--;});}   // the picture is grabbed at the tap; saving may lag while a rebuild is running
$('rate').onchange=()=>{if(capturing){clearTimeout(timer);timer=null;if(rateMode()!=='manual')capture();}refresh();};
$('liveMode').onchange=()=>locSchedule(100);$('liveOvOn').onchange=()=>{if($('liveOvOn').checked)locSchedule(200);else locTick();};
window.__scan={get loc(){return loc;},get lastLoc(){return lastLoc;},get result(){return result;},get frames(){return frames;},get pipeline(){return pipeline;},locTick};

// ---- what is happening, live (status line under the camera) and a session record that can be sent for checking ----
function diagText(){
 const parts=[`ภาพ ${frames.length}${capturing&&lastCap?' ('+(lastCap==='ok'?'ล่าสุดใช้ได้':lastCap)+')':''}`];
 if(busy&&busySparse)parts.push(`จุดสด: กำลังคำนวณ ${Math.round((performance.now()-buildStartAt)/1000)} วินาที`);
 else if(busy)parts.push('กำลังสร้างโมเดลเต็ม');
 else if(result)parts.push(`จุดสด: ${result.reconstruction.points.length} จุด จาก ${result.frameCount} ภาพ`);
 else parts.push(frames.length<6?`จุดสด: รอภาพอีก ${6-frames.length}`:'จุดสด: รอรอบแรก');
 if(result)parts.push(lastLoc?(lastLoc.ok?`กล้อง: เจอตำแหน่ง (${lastLoc.inliers})`:`กล้อง: หาไม่เจอ (${locReason(lastLoc.reason)})`):'กล้อง: กำลังหาตำแหน่ง');
 return parts.join(' · ');
}
setInterval(()=>{$('liveDiag').textContent=stream?diagText():'';},1000);
async function snap(label){try{if(!stream||video.readyState<2||!video.videoWidth)return;const w=320,h=Math.round(w*video.videoHeight/video.videoWidth),c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.drawImage(video,0,0,w,h);const ov=$('liveOv');if(ov.width)x.drawImage(ov,0,0,w,h);x.fillStyle='rgba(0,0,0,.65)';x.fillRect(0,h-16,w,16);x.fillStyle='#fff';x.font='10px sans-serif';x.fillText(`${Math.round((performance.now()-REC.t0)/1000)}s | ${label||''}`.slice(0,70),4,h-4);const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.6));if(b){REC.snaps.push({t:Math.round(performance.now()-REC.t0),blob:b});if(REC.snaps.length>16)REC.snaps.shift();}}catch(e){}}
setInterval(()=>{if(stream&&(capturing||result))snap(diagText());},6000);
function recSummary(){
 const ev=REC.events,by=t=>ev.filter(e=>e.type===t),num=a=>a.filter(v=>Number.isFinite(v)),med=a=>{a=num(a).sort((x,y)=>x-y);return a.length?a[a.length>>1]:null;};
 const fr=by('frame'),rj=by('reject'),loc=by('locate'),bs=by('build-done'),bf=by('build-fail'),L=[];
 L.push(`บันทึกการทำงาน Object Scan รุ่น 0.11 · ใช้งานมา ${Math.round((performance.now()-REC.t0)/1000)} วินาที`);
 L.push(`ภาพที่เก็บได้ ${fr.length} · ถูกปฏิเสธ ${rj.length} (คุณภาพ ${rj.filter(e=>e.why==='quality').length}, ซ้ำ ${rj.filter(e=>e.why==='same').length})`);
 if(fr.length)L.push(`ความคมชัดของภาพที่ใช้ (มัธยฐาน) ${med(fr.map(e=>e.sharp))} · ความสว่าง ${med(fr.map(e=>e.mean))}`);
 L.push(`รอบคำนวณ: สำเร็จ ${bs.length} (จุดสด ${bs.filter(e=>e.sparse).length}, ผิวเต็ม ${bs.filter(e=>!e.sparse).length}) · ล้มเหลว ${bf.length}`);
 bs.forEach(e=>L.push(`  - [${Math.round(e.t/1000)}s] ${e.sparse?'จุดสด':'ผิวเต็ม'} ${e.frames} ภาพ → เชื่อมได้ ${e.registered} · ${e.points} จุด · ${e.faces} สามเหลี่ยม · ใช้เวลา ${e.sec} วินาที`));
 bf.slice(-5).forEach(e=>L.push(`  ! ล้มเหลว (${e.sparse?'จุดสด':'เต็ม'}): ${e.msg}`));
 const ok=loc.filter(e=>e.ok),bad=loc.filter(e=>!e.ok),why={};bad.forEach(e=>{why[e.why]=(why[e.why]||0)+1;});
 L.push(`หาตำแหน่งกล้องจากโมเดล: สำเร็จ ${ok.length} ครั้ง, ไม่สำเร็จ ${bad.length} ครั้ง ${Object.keys(why).length?JSON.stringify(why):''} · เวลาต่อครั้ง (มัธยฐาน) ${med(loc.map(e=>e.ms))} ms`);
 if(ok.length)L.push(`  จุดอ้างอิงเมื่อสำเร็จ (มัธยฐาน) ${med(ok.map(e=>e.inl))}`);
 L.push('ข้อความบนแถบสถานะล่าสุด:');by('bar').slice(-12).forEach(e=>L.push(`  [${Math.round(e.t/1000)}s] ${e.text}`));
 return L.join(String.fromCharCode(10));
}
$('recBtn').onclick=async()=>{try{await snap('บันทึก');const env={version:RELEASE,ua:navigator.userAgent,cores:navigator.hardwareConcurrency,memGB:navigator.deviceMemory??null,screen:[screen.width,screen.height,devicePixelRatio],video:[video.videoWidth,video.videoHeight],settings:{quality:$('quality').value,roi:$('roi').value,deshade:$('deshade').checked,liveBuild:$('liveBuild').checked,liveOvOn:$('liveOvOn').checked,liveMode:$('liveMode').value},frames:frames.length,result:result?{sparse:!!result.sparseOnly,frames:result.frameCount,registered:result.registered,points:result.reconstruction.points.length,faces:result.mesh.stats.faces}:null};
 const archive={'summary.txt':strToU8(recSummary()),'session.json':strToU8(JSON.stringify({env,events:REC.events},null,1))};
 for(const sn of REC.snaps)archive[`snap_${String(Math.round(sn.t/1000)).padStart(4,'0')}s.jpg`]=new Uint8Array(await sn.blob.arrayBuffer());
 save('scan-session.zip',zipSync(archive,{level:0}),'application/zip');}catch(e){$('error').textContent=e.message;}};
rec('env',{ua:navigator.userAgent,cores:navigator.hardwareConcurrency,mem:navigator.deviceMemory??null,screen:[screen.width,screen.height,devicePixelRatio]});
window.addEventListener('error',e=>rec('js-error',{msg:String(e.message).slice(0,160)}));window.addEventListener('unhandledrejection',e=>rec('js-error',{msg:('rej '+(e.reason&&e.reason.message||e.reason)).slice(0,160)}));
$('quality').onchange=$('deshade').onchange=()=>{if(result)status('เปลี่ยนการตั้งค่าแล้ว กด “คำนวณชุดภาพนี้อีกครั้ง” เพื่ออัปเดตโมเดล');};

// ---- 0.11: two full-screen pages (1 camera, 2 model), shutter button, gallery, build button ----
function showPage(p){const app=$('app');app.dataset.page=p;$('pageCam').hidden=p!=='cam';$('pageModel').hidden=p!=='model';if(p==='model')requestAnimationFrame(()=>viewer?.resize());}
function toast(t){window.__toast(t);}
let flashT;function flash(){const f=$('flash');f.classList.add('on');clearTimeout(flashT);flashT=setTimeout(()=>f.classList.remove('on'),90);try{if(navigator.userActivation?.hasBeenActive)navigator.vibrate?.(12);}catch(e){}}
const SHEETS=['sheetSettings','sheetMore'];
function closeSheets(){SHEETS.forEach(i=>{$(i).hidden=true;});}
function openSheet(id){closeSheets();$(id).hidden=false;}
$('openSettings').onclick=()=>openSheet('sheetSettings');$('openMore').onclick=()=>openSheet('sheetMore');
document.querySelectorAll('[data-close]').forEach(b=>{b.onclick=closeSheets;});
SHEETS.forEach(i=>$(i).addEventListener('pointerdown',e=>{if(e.target===$(i))closeSheets();}));
function closeGallery(){$('gallery').hidden=true;}
function openGallery(){if(!frames.length)return;pauseCapture();closeSheets();$('gallery').hidden=false;showFrame(frames.length-1);}
$('galleryBtn').onclick=openGallery;$('galClose').onclick=closeGallery;
$('shutter').onclick=async()=>{
 if(!stream||loading||opening)return;
 if(frames.length&&source!=='camera'){if(!await confirmNew('ภาพในหน้านี้มาจากการนำเข้าหรือภาพทดสอบ เริ่มชิ้นใหม่เพื่อถ่ายด้วยกล้องหรือไม่?'))return;reset();}
 if(rateMode()==='manual'){
  if(frames.length>=CAPTURE_LIMIT){toast('ครบจำนวนภาพแล้ว ดาวน์โหลด ZIP หรือลบภาพที่ไม่ต้องการในแกลเลอรี');return;}
  if(!capturing&&!beginCapture())return;
  shootNow();
 }else if(capturing){pauseCapture();$('captureHint').textContent='พักการถ่ายอัตโนมัติ กดปุ่มกลมเพื่อถ่ายต่อ';}
 else if(beginCapture()){$('captureHint').textContent='กำลังถ่ายอัตโนมัติ ขยับรอบวัตถุช้า ๆ กดปุ่มกลมอีกครั้งเพื่อพัก';capture();}
};
function startBuild(){
 if(loading||opening)return;
 const n=frames.length;
 if(n<8){toast(n?`ตอนนี้มี ${n} ภาพ ต้องมีอย่างน้อย 8 ภาพจากหลายมุมจึงจะสร้าง 3 มิติได้`:'ยังไม่มีภาพ กดปุ่มกลมเพื่อถ่ายรอบวัตถุก่อน');return;}
 pauseCapture();closeSheets();closeGallery();
 if(!ready||!viewer||!browserPreviewAllowed(n,mixedAspect())){openDesktop();return;}
 userBuild=true;allowCompute=true;
 showPage('model');
 if(result&&!result.sparseOnly&&result.frameCount===n&&!busy){status(`แสดงโมเดลที่สร้างจาก ${n} ภาพ`);refresh();return;}
 noFull=false;lastAttempt=0;status(`เริ่มสร้างโมเดล 3 มิติจาก ${n} ภาพ…`);schedule(true);
}
$('build').onclick=startBuild;
$('backCam').onclick=async()=>{if(busy){if(!await confirmNew('กำลังสร้างโมเดลอยู่ หยุดคำนวณแล้วกลับไปถ่ายเพิ่มหรือไม่?','หยุดและกลับไปถ่าย','คำนวณต่อ'))return;$('cancel').click();}userBuild=false;showPage('cam');refresh();};
$('retry2').onclick=()=>{closeSheets();$('retry').click();};$('reset2').onclick=()=>{closeSheets();$('reset').click();};
$('retry').addEventListener('click',()=>{userBuild=true;});
showPage('cam');

const openDesktop = wireDesktop({exportPhotos, saveModel, frameCount:()=>frames.length, pause:()=>{pauseCapture();closeSheets();closeGallery();}});
