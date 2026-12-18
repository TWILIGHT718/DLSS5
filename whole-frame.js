// Memory-bounded scheduling of the same graph. Only local layers see a subrectangle.
// The 8 global blocks consume the complete assembled 1/8-resolution encoder field.
import { Network } from './OpenDLSS-NR/ports/browser-webgpu/src/network.js';
import { Model } from './OpenDLSS-NR/ports/browser-webgpu/src/model.js';
import { geometryFromValid, geometryFromField } from './OpenDLSS-NR/ports/browser-webgpu/src/geometry.js';
import { requestDevice, readBack } from './OpenDLSS-NR/ports/browser-webgpu/src/gpu.js';
import { composeImage } from './OpenDLSS-NR/ports/browser-webgpu/src/parity.js';

const CORE = 384;
const HALO = 192;
// In input pixels, 1 full-, 4 half-, and 4 quarter-resolution 8x8 attention
// windows plus the pooling footprints reach at most 7 + 56 + 112 + 7 = 182.
// A 192-pixel halo also preserves every window phase (multiple of 32).
const SPAN = CORE + 2 * HALO;
const fields = {block0:[1,32], skip32:[2,32], skip64:[4,64], deep:[8,128], decoded:[8,128]};
function regions(extent) {
  const span = Math.min(SPAN, extent);
  const result = [];
  for (let start=0; start<extent; start+=CORE) {
    const origin = Math.max(0, Math.min(start-HALO, extent-span));
    result.push({start, origin, size:Math.min(CORE,extent-start)});
  }
  return result;
}
function reflect(x, size) {
  if (size===1) return 0;
  const a=x%(2*size-2);
  return Math.min(a,2*size-2-a);
}
function proxyFor(input, field, x, y, width, height) {
  const proxy = new Float32Array(width*height*4);
  for(let j=0;j<height;j++) {
    const row=reflect(reflect(y+j,field.validHeight),input.height)*input.width;
    for(let i=0;i<width;i++) {
      const src=4*(row+reflect(reflect(x+i,field.validWidth),input.width)), dst=4*(j*width+i);
      for(let c=0;c<3;c++) proxy[dst+c]=input.data[src+c]/255;
      proxy[dst+3]=1;
    }
  }
  return proxy;
}
// Row pitches, x positions and row widths are expressed in bytes (or RGBA elements).
function copyRect(src,srcPitch,sx,sy,dst,dstPitch,dx,dy,width,height) {
  for(let j=0;j<height;j++) {
    const offset=(sy+j)*srcPitch+sx;
    dst.set(src.subarray(offset,offset+width),(dy+j)*dstPitch+dx);
  }
}
function checkAlignment(n) {
  if(n%32!==0) throw Error('整帧分区没有对齐特征图');
}
export async function renderWhole(input, progress, capture = false) {
  const begin=performance.now();
  const field=geometryFromValid(Math.max(320,input.width),Math.max(320,input.height));
  const width=Math.min(SPAN,field.fullWidth), height=Math.min(SPAN,field.fullHeight);
  const local=geometryFromField(width,height,width,height);
  const patches=[];
  for(const y of regions(field.fullHeight)) for(const x of regions(field.fullWidth)) {
    checkAlignment(x.origin);checkAlignment(y.origin);
    patches.push({x,y});
  }
  const {device}=await requestDevice();
  let failure;
  device.addEventListener('uncapturederror',e=>{failure=new Error(e.error.message || 'GPU 工作缓冲分配失败');});
  const lost=device.lost.then(info=>{throw Error('WebGPU 设备中断：'+(info.message || info.reason));});
  async function execute() {
    const model=await new Model(device).load('/weights',(n,total)=>progress('整帧推理 · 读取权重 '+Math.round(n/total*100)+'%'));
    const host={};
    for(const [key,[scale,channels]] of Object.entries(fields)) {
      if(key!=='decoded') host[key]=new Uint8Array((field.fullWidth/scale)*(field.fullHeight/scale)*channels);
    }
    const output=new ImageData(input.width,input.height);
    const residual=capture ? new Float32Array(input.width*input.height*3) : null;
    async function stage(segment,geometry,work) {
      if(failure)throw failure;
      const label={encoder:'编码',global:'全图注意力',decoder:'解码'}[segment];
      const net=await Network.create({device,model,field:geometry,segment,onProgress:msg=>{
        if(msg.startsWith('compiling kernels')) progress('整帧推理 · 准备'+label+' '+msg.slice(17));
      }});
      try {await work(net);if(failure)throw failure;} finally {net.destroy();}
    }
    await stage('encoder',local,async net=>{
      for (const [i,{x,y}] of patches.entries()) {
        if(failure)throw failure;
        progress('整帧推理 · 编码 '+(i+1)+' / '+patches.length);
        const proxy=proxyFor(input,field,x.origin,y.origin,width,height);
        await net.featuresFromProxy(proxy,{proxy:{width,height},originX:x.origin,originY:y.origin,autoMask:true});
        await net.run(12);
        for(const [key,t] of Object.entries(net.graph.outputs)) {
          const [s,c]=fields[key], bytes=new Uint8Array(await readBack(device,t.buffer,t.validBytes));
          copyRect(bytes,width/s*c,(x.start-x.origin)/s*c,(y.start-y.origin)/s,
                   host[key],field.fullWidth/s*c,x.start/s*c,y.start/s,x.size/s*c,y.size/s);
        }
      }
    });
    await stage('global',field,async net=>{
      device.queue.writeBuffer(net.graph.inputs.deep.buffer,0,host.deep);
      delete host.deep;
      await net.run(4,(n,total)=>progress('整帧推理 · 全局网络 '+Math.round(n/total*100)+'%'));
      const t=net.graph.outputs.decoded;
      host.decoded=new Uint8Array(await readBack(device,t.buffer,t.validBytes));
    });
    await stage('decoder',local,async net=>{
      for(const [i,{x,y}] of patches.entries()) {
        if(failure)throw failure;
        progress('整帧推理 · 解码 '+(i+1)+' / '+patches.length);
        for(const [key,t] of Object.entries(net.graph.inputs)) {
          const [s,c]=fields[key], pitch=width/s*c;
          const bytes=new Uint8Array(pitch*height/s);
          copyRect(host[key],field.fullWidth/s*c,x.origin/s*c,y.origin/s,bytes,pitch,0,0,pitch,height/s);
          device.queue.writeBuffer(t.buffer,0,bytes);
        }
        await net.run(12);
        const head=await net.readHead();
        if(!head.every(Number.isFinite))throw Error('整帧输出含无效数值');
        const proxy=proxyFor(input,field,x.origin,y.origin,width,height);
        const rgba=composeImage(head,{proxy},local);
        const w=Math.min(x.size,input.width-x.start), h=Math.min(y.size,input.height-y.start);
        if(capture) for(let j=0;j<h;j++) for(let col=0;col<w;col++) {
          const src=4*((y.start-y.origin+j)*local.fullWidth+x.start-x.origin+col);
          const dst=3*((y.start+j)*input.width+x.start+col);
          for(let c=0;c<3;c++) residual[dst+c]=head[src+c]*0.25;
        }
        if(w>0 && h>0)copyRect(rgba.data,width*4,(x.start-x.origin)*4,y.start-y.origin,
          output.data,input.width*4,x.start*4,y.start,w*4,h);
      }
    });
    return {image:output,residual,count:1,seconds:(performance.now()-begin)/1000};
  }
  try {return await Promise.race([execute(),lost]);}
  finally {device.destroy();}
}

