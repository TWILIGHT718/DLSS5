import {luminance} from './reliability.js';

const linear=Float64Array.from({length:256},(_,i)=>{
  const s=i/255;
  return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4;
});
function labCurve(t) {
  return t>216/24389 ? Math.cbrt(t) : (24389/27*t+16)/116;
}
function lab(data,i,out) {
  const r=linear[data[i]], g=linear[data[i+1]], b=linear[data[i+2]];
  const x=labCurve((0.4124564*r+0.3575761*g+0.1804375*b)/0.95047);
  const y=labCurve(0.2126729*r+0.7151522*g+0.072175*b);
  const z=labCurve((0.0193339*r+0.119192*g+0.9503041*b)/1.08883);
  out[0]=116*y-16; out[1]=500*(x-y); out[2]=200*(y-z);
}

export function energy(input,output) {
  let sum=0;
  for(let i=0;i<input.length;i+=4) for(let c=0;c<3;c++) sum+=(input[i+c]-output[i+c])**2;
  return sum;
}

// Block SSIM on display-coded luma. Tiles at the right and bottom include all remaining pixels.
export function measure(input,output,w,h,baseEnergy) {
  const x=luminance(input), y=luminance(output);
  let ssim=0, edges=0, gradient=0, flat=0, excess=0, delta=0;
  const a=[0,0,0], b=[0,0,0];
  for(let top=0;top<h;top+=8) for(let left=0;left<w;left+=8) {
    let sx=0,sy=0,xx=0,yy=0,xy=0,n=0;
    for(let row=top;row<Math.min(h,top+8);row++) for(let col=left;col<Math.min(w,left+8);col++) {
      const p=row*w+col, u=x[p],v=y[p];
      sx+=u; sy+=v; xx+=u*u; yy+=v*v; xy+=u*v; n++;
      lab(input,p*4,a); lab(output,p*4,b);
      delta+=Math.sqrt((a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2);
      if(col===0||row===0||col===w-1||row===h-1) continue;
      const gx=x[p+1]-x[p-1],gy=x[p+w]-x[p-w];
      if(gx*gx+gy*gy>=32*32) {
        edges++;
        gradient+=Math.hypot(y[p+1]-y[p-1]-gx,y[p+w]-y[p-w]-gy);
      }
      if(Math.max(Math.abs(x[p-1]-u),Math.abs(x[p+1]-u),Math.abs(x[p-w]-u),Math.abs(x[p+w]-u))<=3) {
        flat++;
        if(Math.abs(v-(y[p+1]+y[p-1]+y[p-w]+y[p+w])/4)>6) excess++;
      }
    }
    const mx=sx/n,my=sy/n;
    ssim+=n*(2*mx*my+6.5025)*(2*(xy/n-mx*my)+58.5225)/
      ((mx*mx+my*my+6.5025)*(xx/n-mx*mx+yy/n-my*my+58.5225));
  }
  const e=energy(input,output);
  return {ssim:ssim/(w*h),deltaE76:delta/(w*h),edgeError:edges?gradient/edges:null,
    flatExcessPct:flat?100*excess/flat:null,rms:Math.sqrt(e/(3*w*h)),
    retainedPct:baseEnergy?100*Math.sqrt(e/baseEnergy):null};
}