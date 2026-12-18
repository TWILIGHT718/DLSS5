// Separable running sums, with replicated borders. Three box passes approximate a Gaussian.
function pass(src, dst, lines, length, stride, pitch, r) {
  const span = 2*r+1;
  for (let line=0; line<lines; line++) {
    const start=line*pitch;
    let sum=(r+1)*src[start];
    for (let j=1;j<=r;j++) sum+=src[start+Math.min(j,length-1)*stride];
    for (let j=0;j<length;j++) {
      dst[start+j*stride]=sum/span;
      sum+=src[start+Math.min(length-1,j+r+1)*stride]-src[start+Math.max(0,j-r)*stride];
    }
  }
}

export function blur(data,w,h,r,passes=1) {
  const temp=new Float32Array(data.length);
  for (let n=0;n<passes;n++) {
    pass(data,temp,h,w,1,w,r);
    pass(temp,data,w,h,w,1,r);
  }
  return data;
}

export function bands(residual,w,h,c) {
  const small=new Float32Array(w*h);
  for(let i=0;i<small.length;i++) small[i]=residual[3*i+c];
  const low=small.slice();
  blur(small,w,h,2,3);
  blur(low,w,h,11,3);
  return {small,low};
}

// Strong, coherent contours get more protection than fine repeating textures.
export function contentWeights(edge, texture) {
  const contour=edge*(1-0.55*texture);
  return [0.98-0.08*contour, 0.90-0.48*contour, 0.68+0.30*texture-0.24*contour];
}