import {bands,contentWeights} from './multiscale.js';
import {analyse,protection} from './reliability.js';
import {overlapRisk} from './overlap.js';

// Bit mask: A=1 multi-scale, B=2 reliability, C=4 overlap. No active bit returns exact Baseline.
export function prepare(input,base,residual,variance,w,h) {
  const maps=analyse(input,base,w,h);
  const scales=[0,1,2].map(c=>bands(residual,w,h,c));
  return function fuse(mask) {
    if (!variance) mask &= 3;
    if (!mask) return base;
    const out=new Uint8ClampedArray(base);
    for(let p=0;p<w*h;p++) {
      const overlap=mask&4 ? overlapRisk(variance[p]) : 0;
      const risk=mask&2 ? maps.risk[p] : 0;
      if (!(mask&1) && !risk && !overlap) continue;
      if (!(mask&1)) {
        const gain=(1-0.85*risk)*(1-0.58*overlap);
        for(let c=0;c<3;c++) out[p*4+c]=input[p*4+c]+255*gain*residual[p*3+c];
        continue;
      }
      const content=contentWeights(maps.edge[p],maps.texture[p]);
      const protect=protection(risk);
      const lowGain=content[0]*protect[0]*(1-0.22*overlap);
      const midGain=content[1]*protect[1]*(1-0.58*overlap);
      const highGain=content[2]*protect[2]*(1-0.72*overlap);
      for(let c=0;c<3;c++) {
        const i=p*4+c;
        const {small,low}=scales[c];
        const delta=lowGain*low[p]+midGain*(small[p]-low[p])+highGain*(residual[3*p+c]-small[p]);
        out[i]=input[i]+255*delta;
      }
    }
    return out;
  };
}
