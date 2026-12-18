import {blur} from './multiscale.js';

export function luminance(data) {
  const y=new Float32Array(data.length/4);
  for(let p=0;p<y.length;p++) {
    const i=p*4;
    y[p]=0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2];
  }
  return y;
}

const unit=x=>Math.min(1,Math.max(0,x));

export function analyse(input,base,w,h) {
  const x=luminance(input), y=luminance(base);
  const edge=new Float32Array(w*h), texture=new Float32Array(w*h);
  const risk=new Float32Array(w*h);
  for(let p=0;p<x.length;p++) {
    const l=p%w?p-1:p, r=p%w<w-1?p+1:p;
    const u=p>=w?p-w:p, d=p<x.length-w?p+w:p;
    const gx=x[r]-x[l], gy=x[d]-x[u], length=Math.sqrt(gx*gx+gy*gy);
    const bx=y[r]-y[l], by=y[d]-y[u];
    const highX=Math.abs(x[p]-(x[l]+x[r]+x[u]+x[d])/4);
    const highY=Math.abs(y[p]-(y[l]+y[r]+y[u]+y[d])/4);
    edge[p]=unit((length-8)/42);
    texture[p]=Math.min(highX,24);
    const direction=unit(1-(gx*bx+gy*by+16)/Math.sqrt((length*length+16)*(bx*bx+by*by+16)));
    const mismatch=unit(Math.hypot(bx-gx,by-gy)/(length+14));
    const invented=unit((highY-1.45*highX-1.5)/9);
    const i=4*p, dy=y[p]-x[p];
    const chroma=Math.max(Math.abs(base[i]-input[i]-dy), Math.abs(base[i+1]-input[i+1]-dy), Math.abs(base[i+2]-input[i+2]-dy));
    risk[p]=unit(edge[p]*(0.6*direction+0.55*mismatch)+0.85*invented+0.55*unit((chroma-6)/22));
  }
  blur(edge,w,h,1);
  blur(texture,w,h,3);
  blur(risk,w,h,2);
  for(let i=0;i<texture.length;i++) texture[i]=unit(texture[i]/6);
  return {edge,texture,risk};
}

export function protection(risk) {
  return [1-0.32*risk,1-0.85*risk,1-0.95*risk];
}