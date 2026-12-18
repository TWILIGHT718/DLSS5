import { renderWhole } from './whole-frame.js';
import { Network } from '/OpenDLSS-NR/ports/browser-webgpu/src/network.js';
import { requestDevice } from '/OpenDLSS-NR/ports/browser-webgpu/src/gpu.js';
import { geometryFromValid } from '/OpenDLSS-NR/ports/browser-webgpu/src/geometry.js';
import { composeImage } from '/OpenDLSS-NR/ports/browser-webgpu/src/parity.js';
import { accumulate, finishOverlap } from './adaptive/overlap.js';

const tileSize = 768;
const step = 512;
let graph;

export function releaseGraph() {
  graph?.destroy();
  graph = null;
}
async function graphFor(width, height, progress) {
  if (graph?.geometry.validWidth === width && graph.geometry.validHeight === height) return graph;
  releaseGraph();
  const { device } = await requestDevice();
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  try {
    const field = geometryFromValid(width, height);
    // The full-resolution QKV buffer stores 96 half channels per pixel.
    const bytes = Math.ceil(field.fullRows / 64) * 64 * 96 * 2;
    if (bytes > Math.min(device.limits.maxBufferSize, device.limits.maxStorageBufferBindingSize)) {
      throw Error('整帧 QKV 张量超过此 WebGPU 设备的单缓冲上限。可选择原尺寸重叠分块。');
    }
    const result = await Network.create({weights:'/weights',width,height,device,onProgress:progress});
    const invalid = await device.popErrorScope();
    const oom = await device.popErrorScope();
    if (invalid || oom) throw Error((invalid || oom).message || '无法分配整帧工作缓冲');
    graph = result;
    return graph;
  } catch (error) {
    device.destroy();
    throw error;
  }
}
function origins(length, span) {
  const result = [0];
  while (result[result.length-1] + span < length) result.push(result[result.length-1]+step);
  return result;
}
function mirror(value, length) {
  if (length === 1) return 0;
  const period = 2*(length-1), folded = value % period;
  return Math.min(folded, period-folded);
}
function displayProxy(input, x, y, width, height) {
  const pixels=input.data, stride=input.width;
  const data=new Float32Array(width*height*4);
  for(let row=0; row<height; row++) {
    const start=mirror(y+row,input.height)*stride;
    for(let col=0; col<width; col++) {
      const src=(start+mirror(x+col,stride))*4, dst=(row*width+col)*4;
      for(let k=0;k<3;k++) data[dst+k]=pixels[src+k]/255;
      data[dst+3]=1;
    }
  }
  return data;
}
function edgeWeights(origin, span, total) {
  const overlap=tileSize-step;
  return Float32Array.from({length:Math.min(span,total-origin)},(_,offset)=>{
    const inward=Math.min(origin>0?offset+0.5:Infinity,
      origin+span<total?span-offset-0.5:Infinity);
    const t=Math.min(1,inward/overlap);
    return (1-Math.cos(Math.PI*t))/2;
  });
}
export async function renderImage(input, tiled, progress, capture = false) {
  const w=input.width, h=input.height;
  if (!tiled && Math.max(w,h)>tileSize) {
    releaseGraph();
    return renderWhole(input,progress,capture);
  }
  const width=Math.max(320,tiled ? Math.min(w,tileSize) : w);
  const height=Math.max(320,tiled ? Math.min(h,tileSize) : h);
  const xs=origins(w,width), ys=origins(h,height);
  const count=xs.length*ys.length;
  const net=await graphFor(width,height,progress);
  const sum=count>1 ? new Float32Array(w*h*3) : null;
  const norm=count>1 ? new Float32Array(w*h) : null;
  const residual=capture ? new Float32Array(w*h*3) : null;
  const variance=capture && count>1 ? new Float32Array(w*h) : null;
  let done=0;
  const start=performance.now();
  for (const y of ys) for (const x of xs) {
    progress(count===1?'正在进行整帧推理…':'原尺寸推理 · 图块 '+(++done)+' / '+count);
    const proxy=displayProxy(input,x,y,width,height);
    await net.featuresFromProxy(proxy,{proxy:{width,height},originX:x,originY:y,seed:0,autoMask:true,
      conditioning:{style:0,localTone:1,localStructure:1,skinStructure:-1}});
    // Bound submission time on Windows without changing the recorded operations.
    await net.run(12);
    const head=await net.readHead();
    if (!head.every(Number.isFinite) || !head.some(v=>v!==0)) throw Error('模型返回了无效数据');
    const image=composeImage(head,{proxy},net.geometry);
    if (count===1) {
      if (capture) {
        for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
          const k=4*(j*net.geometry.fullWidth+i);
          for(let c=0;c<3;c++) residual[3*(j*w+i)+c]=head[k+c]*0.25;
        }
      }
      const cropped=image.width===w && image.height===h ? image : new ImageData(w,h);
      if(cropped!==image) for(let j=0;j<h;j++) {
        cropped.data.set(image.data.subarray(j*width*4,j*width*4+w*4),j*w*4);
      }
      return {image:cropped,residual,count,seconds:(performance.now()-start)/1000};
    }
    const wx=edgeWeights(x,width,w), wy=edgeWeights(y,height,h);
    for(let j=0;j<wy.length;j++) for(let i=0;i<wx.length;i++) {
      const pixel=(y+j)*w+x+i, local=(j*width+i)*4, weight=wx[i]*wy[j];
      if(capture) accumulate(residual,variance,pixel,norm[pixel],weight,head,4*(j*net.geometry.fullWidth+i));
      norm[pixel]+=weight;
      for(let k=0;k<3;k++) sum[pixel*3+k]+=weight*image.data[local+k];
    }
  }
  const image=new ImageData(w,h);
  for(let p=0;p<norm.length;p++) {
    for(let k=0;k<3;k++) image.data[4*p+k]=sum[p*3+k]/norm[p];
    image.data[4*p+3]=255;
  }
  if(capture) finishOverlap(variance,norm);
  return {image,residual,variance,count,seconds:(performance.now()-start)/1000};
}
