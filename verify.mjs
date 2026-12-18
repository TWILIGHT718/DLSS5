import { compareWholeReference } from './verify-whole.mjs';
// Keep test screenshots and Chrome state outside the application directory.
import {tmpdir} from 'node:os';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {existsSync} from 'node:fs';
const bundledPython=path.join(process.env.USERPROFILE ?? '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
const python=process.env.PYTHON || (existsSync(bundledPython) ? bundledPython : 'python');
const root=fileURLToPath(new URL('.',import.meta.url));
const whole=process.argv.includes('--whole');
const qa=path.join(tmpdir(),'DLSS5-tests',whole?'verification-whole':'verification-4k');await mkdir(qa,{recursive:true});
const profile=await mkdtemp(path.join(qa,'chrome-'));
const server=spawn(python,['-B','serve.py','--test'],{cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit']});
let browser;
try {
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server unavailable');})]);
  browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    [...JSON.parse(execFileSync(python,['-B',path.join(root,'browser_gpu.py')],{encoding:'utf8'})),'--headless=new','--enable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking',
     '--remote-debugging-pipe','--window-size=1250,950','--user-data-dir='+profile,'about:blank'],
     {windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
  let id=0,buf='';const pending=new Map();
  browser.stdio[4].setEncoding('utf8');
  browser.stdio[4].on('data',data=>{
    buf+=data;
    while(buf.includes('\0')) {
      const at=buf.indexOf('\0'),p=JSON.parse(buf.slice(0,at));buf=buf.slice(at+1);
      if(pending.has(p.id)){const [resolve,reject]=pending.get(p.id);pending.delete(p.id);p.error?reject(Error(p.error.message)):resolve(p.result);}
      if(p.method==='Runtime.exceptionThrown')console.log('PAGE ERROR',p.params.exceptionDetails.exception?.description);
    }
  });
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const n=++id; pending.set(n,[resolve,reject]);browser.stdio[3].write(JSON.stringify({id:n,method,params,sessionId})+'\0');
  });
  const gpu=await send('SystemInfo.getInfo'); console.log('GPU',gpu.gpu.devices.map(d=>[d.deviceString,d.deviceId]));
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{
    const r=await page('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  await page('Runtime.enable');await page('Page.navigate',{url:'http://127.0.0.1:8769/'+(whole?'':'?fresh')});
  const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
  async function waitResult() {
    let last='';
    for(let i=0;i<2400;i++){
      await sleep(650);
      const state=await evaluate("document.querySelector('#state')?.textContent");
      if(state!==last){console.log(state);last=state;}
      if(state?.startsWith('运行失败'))throw Error(state);
      if(state?.startsWith('已完成'))return state;
    }throw Error('Inference timed out');
  }
  if(whole){
    await waitResult();
    await evaluate("document.getElementById('state').textContent=''; document.getElementById('maxsize').value='whole'; document.getElementById('gallery').value='elden-grafted.jpg'; document.getElementById('gallery').dispatchEvent(new Event('change'))");
  }
  const firstStart=Date.now(); const sampleStatus=await waitResult(); const firstSeconds=(Date.now()-firstStart)/1000;
  const stats=()=>evaluate(`(async()=>{
    const [a,b]=['off','on'].map(k=>document.getElementById(k));
    const read=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    const x=read(a),y=read(b);let changed=0,sum=0;
    for(let i=0;i<x.length;i+=4){let different=false;for(let j=0;j<3;j++){const d=Math.abs(x[i+j]-y[i+j]);sum+=d;different||=d>0;}changed+=different;}
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',y))).map(v=>v.toString(16).padStart(2,'0')).join('');
    return {width:a.width,height:a.height,changed,meanAbsRGB:sum/(a.width*a.height*3),sha};
  })()`);
  const sameSource=await evaluate(`(async()=>{
    const img=await createImageBitmap(await(await fetch(${JSON.stringify(whole?'/pics/elden-grafted.jpg':'/pics/requiem-grace-rain.jpg')})).blob());
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ref=c.getContext('2d');ref.drawImage(img,0,0);
    const a=ref.getImageData(0,0,c.width,c.height).data;
    const off=document.getElementById('off');
    if(off.width!==c.width||off.height!==c.height)return false;
    const b=off.getContext('2d').getImageData(0,0,c.width,c.height).data;
    return a.every((v,i)=>v===b[i]);
  })()`);if(!sameSource)throw Error('OFF is not original size and pixels');
  const sample=await stats();console.log('SAMPLE',sample);
  if(!sample.changed)throw Error('No changed pixels');
  await writeFile(path.join(qa,'comparison.png'),Buffer.from((await page('Page.captureScreenshot',{format:'png'})).data,'base64'));
  for(const key of ['on']){
    const data=await evaluate("document.getElementById('"+key+"').toDataURL('image/png')");
    await writeFile(path.join(qa,key+'.png'),Buffer.from(data.split(',')[1],'base64'));
  }
  await evaluate("document.getElementById('zoom').click()");
  const ratio=await evaluate("parseFloat(document.getElementById('ratio').textContent)/100");
  if(Math.abs(ratio-1)>0.001)throw Error('1:1 native pixels failed');
  const rect=await evaluate("(()=>{const r=document.getElementById('viewer').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()");
  const mouse=(type,f,buttons)=>page('Input.dispatchMouseEvent',{type,x:rect[0]+f*rect[2],y:rect[1]+rect[3]/2,button:'left',buttons,clickCount:1});
  await mouse('mousePressed',.5,1);await mouse('mouseMoved',.2,1);await mouse('mouseReleased',.2,0);
  if(await evaluate("Math.abs(document.getElementById('split').value-20)>2"))throw Error('Zoom slider did not track drag');
  await evaluate("document.getElementById('fit').click()");
  const result={sampleStatus,sample,firstSeconds,originalPixelsIdentical:sameSource,physicalPixelRatio:ratio,zoomSliderAt20:true};
  if(whole){
    const parity=await compareWholeReference(evaluate);
    result.parity=parity;
    if(parity.mismatches)throw Error('Whole-frame reference mismatch: '+JSON.stringify(parity));
  }else{
    const doc=await page('DOM.getDocument');const {nodeId}=await page('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#file'});
    await page('DOM.setFileInputFiles',{nodeId,files:[path.join(root,'pics','elden-grafted.jpg')]});
    const uploadStatus=await waitResult();const upload=await stats();
    if(await evaluate("document.getElementById('filename').textContent")!=='elden-grafted.jpg'||!upload.changed||sample.sha===upload.sha)throw Error('File selection did not run new input');
    Object.assign(result,{uploadStatus,upload});
  }
  await writeFile(path.join(qa,'result.json'),JSON.stringify(result,null,2)); console.log(result);
  await send('Browser.close').catch(()=>{});
} finally {
  browser?.kill();server.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:8,retryDelay:200});
}
