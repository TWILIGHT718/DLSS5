const el=id=>document.getElementById(id);
const canvas=el('display'), viewer=el('viewer'), split=el('split'), dialog=el('info');
const ctx=canvas.getContext('2d',{alpha:false});
const names=['原图','DLSS 5','优化版'];
const files=['original','baseline','optimized'];
const choices=[...document.querySelectorAll('[data-mode]')];
const frames=files.map((_,i)=>{
  const c=document.createElement('canvas');
  c.id=['off','on','optimized'][i];
  c.hidden=true;
  document.body.append(c);
  return c;
});
let source, record, busy=false, mode=3;
let scale=1, cx=0, cy=0, fit=true, selecting=false, drag;
const status=text=>{el('state').textContent=text;};
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function dimensions() {
  const w=frames[0].width,h=frames[0].height;
  const min=Math.min(canvas.width/w,canvas.height/h);
  if(fit) scale=min;
  scale=clamp(scale,Math.min(min,1),Math.max(16,min));
  const dx=canvas.width/(2*scale),dy=canvas.height/(2*scale);
  cx=dx>=w/2?w/2:clamp(cx,dx,w-dx);
  cy=dy>=h/2?h/2:clamp(cy,dy,h-dy);
  return {x:Math.round(canvas.width/2-cx*scale),y:Math.round(canvas.height/2-cy*scale),w:w*scale,h:h*scale};
}

function paint() {
  const {width,height}=canvas;
  ctx.fillStyle='#07090d';
  ctx.fillRect(0,0,width,height);
  const box=dimensions();
  const draw=i=>ctx.drawImage(frames[i],box.x,box.y,box.w,box.h);
  ctx.imageSmoothingEnabled=scale<1;
  ctx.imageSmoothingQuality='high';
  const compare=record && mode===3;
  el('divider').hidden=!compare || selecting;
  el('pair').hidden=!compare;
  if(compare) {
    const [a,b]=el('pair').value.split('').map(Number);
    draw(a);
    ctx.save();
    ctx.beginPath();
    ctx.rect(width*Number(split.value)/100,0,width,height);
    ctx.clip();
    draw(b);
    ctx.restore();
    el('left').textContent=names[a];
    el('right').textContent=names[b];
    el('divider').style.setProperty('--position',split.value+'%');
  } else draw(record?mode:0);
  el('ratio').textContent=Math.round(scale*100)+'%';
  choices.forEach((button,i)=>button.setAttribute('aria-pressed',i===mode));
}
new ResizeObserver(()=>{
  canvas.width=Math.max(1,Math.round(viewer.clientWidth*devicePixelRatio));
  canvas.height=Math.max(1,Math.round(viewer.clientHeight*devicePixelRatio));
  paint();
}).observe(viewer);

function selectRegion(on) {
  selecting=on;
  drag=null;
  viewer.classList.toggle('marking',on);
  el('selection').hidden=true;
  el('region').setAttribute('aria-pressed',on);
  paint();
}
function switchMode(i) {
  if(record) {mode=i;selectRegion(false);}
}
choices.forEach((b,i)=>b.onclick=()=>switchMode(i));
el('pair').onchange=paint;
window.addEventListener('keydown',e=>{
  if(dialog.open || e.ctrlKey || e.metaKey || e.altKey || e.target.tagName==='SELECT') return;
  if(e.key==='Escape') selectRegion(false);
  if(['1','2','3'].includes(e.key)) switchMode(Number(e.key)-1);
});
function zoom(factor,x=canvas.width/2,y=canvas.height/2) {
  const previous=scale;
  fit=false;
  scale*=factor;
  dimensions();
  cx+=(x-canvas.width/2)*(1/previous-1/scale);
  cy+=(y-canvas.height/2)*(1/previous-1/scale);
  selectRegion(false);
}
el('zoom').onclick=()=>zoom(1/scale);
el('fit').onclick=()=>{fit=true;selectRegion(false);};
el('plus').onclick=()=>zoom(1.4);
el('minus').onclick=()=>zoom(1/1.4);
el('region').onclick=()=>selectRegion(!selecting);
viewer.addEventListener('wheel',e=>{
  e.preventDefault();
  const r=viewer.getBoundingClientRect();
  zoom(e.deltaY>0?1/1.2:1.2,(e.clientX-r.left)*devicePixelRatio,(e.clientY-r.top)*devicePixelRatio);
},{passive:false});
split.oninput=paint;
function slide(e) {
  const r=viewer.getBoundingClientRect();
  split.value=(e.clientX-r.left)*100/r.width;
  paint();
}
split.onpointerdown=e=>{e.preventDefault();split.focus();split.setPointerCapture(e.pointerId);slide(e);};
split.onpointermove=e=>{if(split.hasPointerCapture(e.pointerId)) slide(e);};
canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.offsetX,y:e.offsetY,cx,cy};
};
function rectangle(e) {
  const box=dimensions(), d=devicePixelRatio;
  const x=v=>clamp(v,Math.max(0,box.x/d),Math.min(viewer.clientWidth,(box.x+box.w)/d));
  const y=v=>clamp(v,Math.max(0,box.y/d),Math.min(viewer.clientHeight,(box.y+box.h)/d));
  return {left:Math.min(x(drag.x),x(e.offsetX)),top:Math.min(y(drag.y),y(e.offsetY)),
    width:Math.abs(x(drag.x)-x(e.offsetX)),height:Math.abs(y(drag.y)-y(e.offsetY))};
}
canvas.onpointermove=e=>{
  if(!drag) return;
  if(selecting) {
    const rect=rectangle(e);
    el('selection').hidden=false;
    for(const [k,v] of Object.entries(rect)) el('selection').style[k]=v+'px';
  } else {
    cx=drag.cx+(drag.x-e.offsetX)*devicePixelRatio/scale;
    cy=drag.cy+(drag.y-e.offsetY)*devicePixelRatio/scale;
    paint();
  }
};
canvas.onpointerup=e=>{
  if(!drag) return;
  if(selecting) {
    const r=rectangle(e),box=dimensions();
    if(r.width>5 && r.height>5) {
      cx=((r.left+r.width/2)*devicePixelRatio-box.x)/scale;
      cy=((r.top+r.height/2)*devicePixelRatio-box.y)/scale;
      fit=false;
      scale*=Math.min(viewer.clientWidth/r.width,viewer.clientHeight/r.height);
    }
    selectRegion(false);
  }
  drag=null;
};
canvas.onpointercancel=()=>selectRegion(false);

function lock(on) {
  busy=on;
  for(const id of ['gallery','pick','maxsize','run','history']) el(id).disabled=on;
  for(const b of [...choices,el('metrics'),el('save')]) b.disabled=on||!record;
}
function showFrame(i,image) {
  const c=frames[i];
  c.width=image.width;c.height=image.height;
  const g=c.getContext('2d',{willReadFrequently:true});
  if(image instanceof ImageData) g.putImageData(image,0,0);
  else g.drawImage(image,0,0);
}
function describe(name,w,h) {
  el('filename').textContent=name;
  el('dimensions').textContent=w+' × '+h;
  fit=true;cx=w/2;cy=h/2;
  selectRegion(false);
}
function postprocess(input,result) {
  const worker=new Worker('/adaptive/worker.js',{type:'module'});
  const data={input:input.data,base:result.image.data,residual:result.residual,variance:result.variance,
              width:input.width,height:input.height,mask:7};
  return new Promise((resolve,reject)=>{
    worker.onmessage=e=>e.data.error?reject(Error(e.data.error)):resolve(e.data);
    worker.onerror=e=>reject(Error(e.message));
    worker.postMessage(data,[data.input,data.base,data.residual,data.variance].filter(Boolean).map(a=>a.buffer));
  }).finally(()=>worker.terminate());
}
async function save() {
  const blobs=await Promise.all(frames.map(c=>new Promise(resolve=>c.toBlob(resolve,'image/png'))));
  if(blobs.some(b=>!b)) throw Error('PNG 编码失败');
  const meta=new TextEncoder().encode(JSON.stringify({...record,sizes:blobs.map(b=>b.size)}));
  const prefix=new DataView(new ArrayBuffer(4));
  prefix.setUint32(0,meta.length);
  const response=await fetch('/save',{method:'POST',body:new Blob([prefix,meta,...blobs],{type:'application/octet-stream'})});
  if(!response.ok) throw Error('保存失败，请检查磁盘空间和目录权限');
  const data=await response.json();
  status('已完成 · 已保存至 对比结果/'+data.id);
}
el('save').onclick=async()=>{
  lock(true);
  try {await save();} catch(e){status(e.message);} finally {lock(false);}
};
async function loadBitmap(url) {
  const res=await fetch(url);
  if(!res.ok) throw Error('无法读取图片');
  return createImageBitmap(await res.blob());
}
async function processImage(loader,name) {
  if(busy) return;
  lock(true);
  let renderer;
  try {
    if(loader) {
      const next=await loader();
      source?.close();source=next;
    }
    if(!source) throw Error('请选择图片');
    record=null;
    const method=el('maxsize').value;
    const factor=method==='preview'?Math.min(1,768/Math.max(source.width,source.height)):1;
    const w=Math.max(1,Math.round(source.width*factor)),h=Math.max(1,Math.round(source.height*factor));
    frames[0].width=w;frames[0].height=h;
    const g=frames[0].getContext('2d',{willReadFrequently:true});
    g.fillStyle='black';g.fillRect(0,0,w,h);g.imageSmoothingQuality='high';
    g.drawImage(source,0,0,w,h);
    describe(name,w,h);
    const input=g.getImageData(0,0,w,h);
    const progress=s=>status(s.startsWith('loading')?'加载权重…':s.includes('compiling')?'编译着色器…':s==='recording the graph'?'准备计算图…':s);
    renderer=await import('./native-image.js');
    const result=await renderer.renderImage(input,method==='native',progress,true);
    showFrame(1,result.image);
    status('分析结构与纹理…');
    const {output,metrics}=await postprocess(input,result);
    showFrame(2,new ImageData(output,w,h));
    record={name,gallery:el('gallery').value,width:w,height:h,mode:method,mask:result.count>1?7:3,count:result.count,metrics,seconds:result.seconds};
    mode=3;split.value=50;paint();
    status('正在保存三图…');
    try {await save();} catch(e) {status('已完成 · '+e.message);}
  } catch(e) {
    renderer?.releaseGraph();status('运行失败 · '+e.message);
  } finally {lock(false);}
}
async function gallery() {
  if (busy) return;
  const file=el('gallery').value;
  if (el('maxsize').value==='native' && !new URLSearchParams(location.search).has('fresh')) {
    const folder='/gallery/'+encodeURIComponent(file.slice(0,-4))+'/';
    lock(true);
    status('读取本地结果…');
    try {
      const response=await fetch(folder+'metrics.json');
      if (response.ok) {
        const item=await response.json();
        await displaySet(item,folder);
        return;
      }
    } catch (error) {
      console.warn('图库缓存读取失败，将重新推理',file,error);
    } finally {
      lock(false);
    }
  }
  return processImage(()=>loadBitmap('/pics/'+encodeURIComponent(file)),file);
}
el('gallery').onchange=gallery;
el('pick').onclick=()=>el('file').click();
el('file').onchange=e=>{
  const file=e.target.files[0];e.target.value='';
  if(file){el('gallery').value='';processImage(()=>createImageBitmap(file),file.name);}
};
el('run').onclick=()=>processImage(null,el('filename').textContent);
el('maxsize').onchange=()=>el('gallery').value && el('maxsize').value==='native'
  ? gallery() : processImage(null,el('filename').textContent);

function openDialog(title) {
  el('title').textContent=title;el('content').replaceChildren();
  dialog.showModal();
}
el('metrics').onclick=()=>{
  openDialog('全图指标 · 相对原图');
  const table=document.createElement('table');
  const row=table.insertRow();
  for(const title of ['指标','DLSS 5','优化版']) row.insertCell().textContent=title;
  for(const [key,title] of [['ssim','结构相似度 SSIM'],['deltaE76','平均色差 ΔE76'],['edgeError','强边缘梯度误差'],['flatExcessPct','平坦区异常高频 (%)'],['retainedPct','增强幅度保留 (%)']]) {
    const tr=table.insertRow();tr.insertCell().textContent=title;
    for(const m of record.metrics) tr.insertCell().textContent=m[key]==null?'—':m[key].toFixed(4);
  }
  const p=document.createElement('p');
  p.textContent=(record.count>1?'多尺度 · 结构保护 · 重叠分歧抑制':'多尺度 · 结构保护（单次预测，无重叠分歧）')+'。指标衡量原图保真度与增强幅度，框选仅改变视野。';
  el('content').append(table,p);
};
async function displaySet(item,folder) {
  const images=await Promise.all(files.map(f=>loadBitmap(folder+f+'.png')));
  const galleryFile=item.gallery ?? (item.id?.startsWith('4k-') ? item.name : '');
  let next;
  try {
    if (images.some(img=>img.width!==item.width || img.height!==item.height)) throw Error('存档尺寸不一致');
    next=galleryFile && item.mode==='preview' ? await loadBitmap('/pics/'+encodeURIComponent(galleryFile)) : images[0];
    images.forEach((img,i)=>showFrame(i,img));
    source?.close();source=next;
    el('gallery').value=galleryFile;
    el('maxsize').value=item.mode;
    record=item;mode=3;split.value=50;
    describe(item.name,item.width,item.height);
    status('已完成 · '+(item.mode==='whole'?'整帧':item.mode==='preview'?'预览':'原尺寸分块'));
  } finally {
    for(const image of images) if(image!==source) image.close();
  }
}
async function openSet(item) {
  lock(true);
  try {await displaySet(item,'/saved/'+item.id+'/');}
  catch(e) {status('加载失败 · '+e.message);}
  finally {lock(false);}
}
async function historyList() {
  const response=await fetch('/history');
  if(!response.ok) throw Error('读取历史失败');
  return response.json();
}
el('history').onclick=async()=>{
  openDialog('已保存的对比');
  try {
    const items=await historyList();
    if(!items.length) el('content').textContent='暂无保存记录';
    for(const item of items) {
      const b=document.createElement('button');
      b.textContent=[item.name,item.width+' × '+item.height,({native:'分块',whole:'整帧',preview:'预览'})[item.mode],item.id].join('  ·  ');
      b.onclick=()=>{dialog.close();openSet(item);};
      el('content').append(b);
    }
  } catch(e){el('content').textContent=e.message;}
};
await gallery();
