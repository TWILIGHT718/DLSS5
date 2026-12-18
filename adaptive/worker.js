import {prepare} from './fusion.js';
import {measure,energy} from './metrics.js';

self.onmessage=({data})=>{
  try {
    const {input,base,residual,variance,width,height,mask}=data;
    const fuse=prepare(input,base,residual,variance,width,height);
    const output=fuse(mask);
    const reference=energy(input,base);
    const metrics=[base,output].map(image=>measure(input,image,width,height,reference));
    self.postMessage({output,metrics},[output.buffer]);
  } catch(error) { self.postMessage({error:error.message}); }
};