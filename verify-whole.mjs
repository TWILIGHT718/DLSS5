export async function compareWholeReference(evaluate) {
  return evaluate(`(async()=>{
    const {renderWhole}=await import('/whole-frame.js');
    const {Network}=await import('/OpenDLSS-NR/ports/browser-webgpu/src/network.js');
    const {composeImage}=await import('/OpenDLSS-NR/ports/browser-webgpu/src/parity.js');
    const w=832,h=433;
    const pixels=document.querySelector('#off').getContext('2d').getImageData(200,300,w,h);
    const proxy=Float32Array.from(pixels.data,b=>b/255);
    const net=await Network.create({weights:'/weights',width:w,height:h});
    let expected;
    try {
      await net.featuresFromProxy(proxy,{proxy:{width:w,height:h},autoMask:true});
      await net.run();
      expected=composeImage(await net.readHead(),{proxy},net.geometry);
    }finally{net.destroy();}
    const {image}=await renderWhole(pixels,()=>{});
    let mismatches=0,max=0;
    for(let i=0;i<image.data.length;i++){const d=Math.abs(image.data[i]-expected.data[i]);if(d)mismatches++;max=Math.max(max,d);}
    return {width:w,height:h,mismatches,max};
  })()`);
}
