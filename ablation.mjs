import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {prepare} from './adaptive/fusion.js';
import {energy,measure} from './adaptive/metrics.js';

const cache=process.argv[2] || path.join(os.tmpdir(),'DLSS5-v1-capture');
const root=process.argv[3] || '实验结果/version1';
const python=process.env.PYTHON || path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe');
const labels=['Baseline','A','B','AB','C','AC','BC','ABC','Fixed'];
const sha=b=>createHash('sha256').update(b).digest('hex');
const records=[];
await mkdir(root,{recursive:true});

async function evaluate(name) {
  const dir=path.join(cache,name);
  const meta=JSON.parse(await readFile(path.join(dir,'meta.json')));
  const {width:w,height:h}=meta;
  async function array(file,Type,count) {
    const buf=await readFile(path.join(dir,file));
    if(buf.length!==Type.BYTES_PER_ELEMENT*count) throw Error('invalid '+file);
    return new Type(buf.buffer,buf.byteOffset,count);
  }
  const input=await array('input',Uint8ClampedArray,w*h*4);
  const base=await array('base',Uint8ClampedArray,w*h*4);
  const residual=await array('residual',Float32Array,w*h*3);
  const variance=await array('variance',Float32Array,w*h);
  const start=performance.now();
  const fuse=prepare(input,base,residual,variance,w,h);
  const full=fuse(7);
  const postMs=performance.now()-start;
  const reference=energy(input,base);
  if(!reference || !variance.some(v=>v>0)) throw Error('invalid inference '+name);
  const alpha=Math.sqrt(energy(input,full)/reference);
  const fixed=new Uint8ClampedArray(input.length);
  for(let i=0;i<input.length;i++) fixed[i]=input[i]+alpha*(base[i]-input[i]);
  const metrics={};
  let overlapCheck;
  for(let mask=0;mask<labels.length;mask++) {
    const result=mask===8?fixed:mask===7?full:fuse(mask);
    metrics[labels[mask]]={...measure(input,result,w,h,reference),sha256:sha(result)};
    if (mask===3 && meta.size==='crop' && w===1280 && meta.tiles===2) {
      let changedInOverlap=0;
      for(let p=0;p<w*h;p++) {
        const i=4*p;
        if(result[i]===full[i] && result[i+1]===full[i+1] && result[i+2]===full[i+2]) continue;
        if(p%w<512 || p%w>=768) throw Error('C modified a single-coverage pixel in '+name);
        changedInOverlap++;
      }
      overlapCheck={name,changedInOverlap,overlapPixels:256*h,changedOutside:0};
    }
  }
  const record={...meta,postMs,alpha,inputSHA:sha(input),metrics,overlapCheck};
  const target=path.join(root,name);
  await mkdir(target,{recursive:true});
  await writeFile(path.join(dir,'optimized'),full);
  execFileSync(python,['-B','-c',`from PIL import Image
from pathlib import Path
from tempfile import NamedTemporaryFile
import sys
src,dst=map(Path,sys.argv[1:3])
for key,file in [('input','original'),('base','baseline'),('optimized','optimized')]:
    # Replace the directory entry so a rerun never writes through a gallery hard link.
    image=Image.frombytes('RGBA',tuple(map(int,sys.argv[3:])),(src/key).read_bytes())
    with NamedTemporaryFile(dir=dst,suffix='.png',delete=False) as tmp:
        stage=Path(tmp.name)
    try:
        image.save(stage,compress_level=2)
        stage.replace(dst/(file+'.png'))
    finally:
        stage.unlink(missing_ok=True)`,dir,target,String(w),String(h)]);
  await writeFile(path.join(target,'metrics.json'),JSON.stringify(record,null,2));
  console.log(name,metrics.ABC.ssim,metrics.ABC.retainedPct);
  return record;
}

const dirs=(await readdir(cache)).filter(n=>existsSync(path.join(cache,n,'meta.json'))).sort();
for(const name of dirs) {
  const file=path.join(root,name,'metrics.json');
  records.push(process.argv.includes('--resume') && existsSync(file)?JSON.parse(await readFile(file)):await evaluate(name));
}
const keys=['ssim','deltaE76','edgeError','flatExcessPct','rms','retainedPct'];
const lines=['# Version 1 消融实验','','A 多尺度内容调控 · B 结构可靠性 · C 重叠分歧抑制 · Fixed 逐图匹配 ABC 的 RGB 残差 RMS 进行统一混合。','','每张图等权。SSIM、ΔE76、强边缘梯度误差、平坦区异常率均相对输入。RMS 单位为 8 位色阶，保留率以 Baseline 为 100%。各子目录含三张 PNG、逐组指标和像素哈希。'];
for(const size of ['crop','4k']) {
  const subset=records.filter(r=>r.size===size);
  if(!subset.length) continue;
  lines.push('', '## '+(size==='crop'?'中心原像素 1280 × 768':'全幅 3840 × 2160')+' · '+subset.length+' 张','',
    '| 组合 | SSIM ↑ | ΔE76 ↓ | 强边缘误差 ↓ | 平坦区异常 % ↓ | RMS | 保留 % |','|---|---:|---:|---:|---:|---:|---:|');
  for(const label of labels) {
    const means=keys.map(k=>{
      const values=subset.map(r=>r.metrics[label][k]).filter(Number.isFinite);
      return values.length?(values.reduce((s,x)=>s+x,0)/values.length).toFixed(5):'—';
    });
    lines.push('| '+[label,...means].join(' | ')+' |');
  }
  lines.push('', 'ABC 相对 Fixed 的逐图胜场（相等不计）','',
    ...keys.slice(0,4).map(k=>'- '+k+' '+subset.filter(r=>(r.metrics.ABC[k]-r.metrics.Fixed[k])*(k==='ssim'?1:-1)>0).length+'/'+subset.length));
}
await writeFile(path.join(root,'汇总.md'),lines.join('\n')+'\n');
await writeFile(path.join(root,'全部记录.json'),JSON.stringify(records,null,2));
const checks=records.map(r=>r.overlapCheck).filter(Boolean);
if(checks.length) await writeFile(path.join(root,'重叠区校验.json'),JSON.stringify(checks,null,2));
