// Run from the project root. Raw shared predictions stay in temporary storage.
import {createRequire} from 'node:module';
import {spawn, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, writeFile, readdir, appendFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {existsSync} from 'node:fs';
const require = createRequire(import.meta.url);
const deps = path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies');
const {chromium} = require(require.resolve('playwright',{paths:[process.cwd(),path.join(deps,'node')]}));
const python = process.env.PYTHON || path.join(deps,'python/python.exe');
const out = process.argv[2] || path.join(os.tmpdir(),'DLSS5-v1-capture');
await mkdir(out,{recursive:true});
const server = spawn(python,['-B','serve.py','--test'],{windowsHide:true,stdio:['ignore','pipe','inherit']});
let browser;
try {
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server failed')})]);
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-gpu',...JSON.parse(execFileSync(python,['browser_gpu.py']))]});
  const page = await browser.newPage();
  page.on('console',m=>{if(m.type()==='error') console.error(m.text().slice(0,300))});
  await page.route('**/capture',route=>route.fulfill({body:'<!doctype html>',contentType:'text/html'}));
  await page.goto('http://127.0.0.1:8769/capture');
  const files = (await readdir('pics')).filter(n=>n.endsWith('.jpg')).sort();
  const full = ['requiem-grace-rain.jpg','forza-paint.jpg','cp-neon-gate.jpg'];
  let dest;
  await page.route('**/raw/*',async route=>{
    const key = route.request().url().split('/').pop();
    if(!['input','base','residual','variance'].includes(key)) throw Error(key);
    const write=route.request().headers()['x-first']==='true'?writeFile:appendFile;
    await write(path.join(dest,key),route.request().postDataBuffer());
    await route.fulfill({body:'ok'});
  });
  for(const [size,list] of [['crop',files],['4k',full]]) for(const file of list) {
    dest=path.join(out,size+'-'+file.slice(0,-4));
    await mkdir(dest,{recursive:true});
    if(existsSync(path.join(dest,'meta.json'))) continue;
    const meta=await page.evaluate(async ({size,file})=>{
      const {renderImage}=await import('/native-image.js');
      const source=await createImageBitmap(await (await fetch('/pics/'+file)).blob());
      const width=size==='crop'?1280:source.width, height=size==='crop'?768:source.height;
      const x=(source.width-width)/2,y=(source.height-height)/2;
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.canvas.width=width;ctx.canvas.height=height;
      ctx.drawImage(source,-x,-y);source.close();
      const input=ctx.getImageData(0,0,width,height);
      const start=performance.now();
      const result=await renderImage(input,true,()=>{},true);
      const elapsed=(performance.now()-start)/1000;
      for(const [name,bytes] of Object.entries({input:input.data,base:result.image.data,residual:result.residual,variance:result.variance})) {
        const raw=new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        const step=4*1024*1024;
        for(let i=0;i<raw.length;i+=step) {
          await fetch('/raw/'+name,{method:'POST',headers:{'X-First':String(i===0)},body:raw.subarray(i,i+step)});
        }
      }
      return {file,size,x,y,width,height,tiles:result.count,elapsed,at:new Date().toISOString()};
    },{size,file});
    await writeFile(path.join(dest,'meta.json'),JSON.stringify(meta));
    console.log(size,file,meta.elapsed);
  }
} finally {await browser?.close();server.kill()}
