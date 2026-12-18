/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Composite only the current geographic window. Paint independent images
// as they arrive, preserving the chart's order wherever footprints overlap.
const ChartImagery={create({redraw,project,view,state}) {
  const $=id=>document.getElementById(id);
  const {set}=ChartI18n;
  const toggle=$('imagery-on'),alpha=$('imagery-alpha'),status=$('imagery-status');
  const cache=new Map();
  let bytes=0,controller=null,sequence=0,chart=null,mosaic=null,coverage='',reason='',pending=null;
  let focus=null,refreshTimer=null;
  const MAX_BYTES=48*1024*1024,MAX_IMAGES=96,REFRESH_MS=150;
  function report(message,loading=false){
    if(!loading)coverage=message;
    status.setAttribute('aria-busy',String(loading));
    set(status,reason||message);
  }
  function blocked({perspective,bottom,compare,relief}){
    if(compare)return 'Aerial images are hidden during comparison.';
    return perspective&&(bottom||!relief)?'Use 2D or the 3D surface with relief for aerial images.':'';
  }
  function cancel(keepView=false){
    sequence++;controller?.abort();controller=null;
    clearTimeout(refreshTimer);refreshTimer=null;
    if(!keepView)pending=null;
    trim();
    if(status.getAttribute('aria-busy')==='true')report(coverage);
  }
  function clear(){
    cancel();chart=null;mosaic=null;reason='';
    report('Only georeferenced images embedded in the chart are shown.');
  }
  async function bitmap(id,entry,signal){
    const args=new URLSearchParams({chart:id,tile:entry.tile,image:entry.image});
    const key=args.toString();
    if(cache.has(key)){
      const item=cache.get(key);cache.delete(key);cache.set(key,item);return item;
    }
    const result=await fetch('/api/raster?'+key,{signal});
    if(!result.ok)throw Error();
    const image=await createImageBitmap(await result.blob());
    if(signal.aborted||image.width>1024||image.height>1024){image.close();throw Error()}
    if(cache.has(key)){image.close();return cache.get(key)}
    const item={image,cost:image.width*image.height*4};
    cache.set(key,item);bytes+=item.cost;
    return item;
  }
  function trim(){
    while(bytes>MAX_BYTES||cache.size>2*MAX_IMAGES){
      const key=cache.keys().next().value,item=cache.get(key);
      cache.delete(key);bytes-=item.cost;item.image.close();
    }
  }
  function compose(bounds,scale){
    const a=project(bounds.slice(0,2)),b=project(bounds.slice(2)),w=b[0]-a[0],h=b[1]-a[1];
    const factor=Math.min(scale*1.5,3072/w,3072/h,Math.sqrt(6000000/(w*h)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.ceil(w*factor));canvas.height=Math.max(1,Math.ceil(h*factor));
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    const sx=canvas.width/w,sy=canvas.height/h;
    const projectPixel=p=>{
      const [x,y]=project(p);
      return [(x-a[0])*sx,(b[1]-y)*sy];
    };
    function plan(entries){
      // In perspective the point under the centre of the screen is much
      // nearer than the centre of the full geographic bounding rectangle.
      const cx=focus?(focus[0]-a[0])*sx:canvas.width/2;
      const cy=focus?(b[1]-focus[1])*sy:canvas.height/2;
      const jobs=[];
      // The order of ties is significant for overlapping tiles in one level.
      for(const entry of [...entries].sort((a,b)=>a.bits-b.bits)){
        const [west,south,east,north]=entry.bbox;
        // Shared edges snap to the same pixel, leaving no hairline gaps.
        const [x,y]=projectPixel([west,north]).map(Math.round);
        const [right,bottom]=projectPixel([east,south]).map(Math.round);
        const distance=Math.hypot(Math.max(0,x-cx,cx-right),Math.max(0,y-cy,cy-bottom));
        const before=jobs.filter(j=>j.x<right&&x<j.right&&j.y<bottom&&y<j.bottom);
        jobs.push({entry,x,y,right,bottom,distance,before,done:false});
      }
      return jobs.sort((a,b)=>a.distance-b.distance);
    }
    function paint({entry,x,y,right,bottom},bitmap){
      ctx.save();
      try{
        if(entry.clip?.length>=3){
          ctx.beginPath();
          for(const p of entry.clip)ctx.lineTo(...projectPixel(p));
          ctx.closePath();ctx.clip();
        }
        ctx.drawImage(bitmap,x,y,right-x,bottom-y);
      }finally{ctx.restore()}
    }
    return {image:{canvas,west:a[0],north:b[1],width:w,height:h,revision:0},plan,paint};
  }
  async function load(id,bounds,bits,scale){
    cancel();
    if(id!==chart){mosaic=null;chart=id}
    if(!toggle.checked||!id){mosaic=null;return}
    pending=[id,bounds,bits,scale];
    reason=blocked(state());
    if(reason){report(coverage);return}
    const request=sequence;
    controller=new AbortController();
    const signal=controller.signal;
    report('Reading aerial coverage…',true);
    try{
      const args=new URLSearchParams({chart:id,bbox:bounds.join(','),bits});
      const response=await fetch('/api/rasters?'+args,{signal});
      if(!response.ok)throw Error();
      const list=await response.json();
      if(request!==sequence)return;
      if(list.chart_id!==id||!Array.isArray(list.rasters)||list.rasters.length>MAX_IMAGES)throw Error();
      if(!list.rasters.length){
        mosaic=null;report(list.total?'No aerial images in this area.':'This chart has no supported aerial images.');
        redraw();return;
      }
      const result=compose(bounds,scale);
      const queue=result.plan(list.rasters),active=new Set();
      const current=()=>request===sequence&&!signal.aborted&&toggle.checked;
      let count=0,lastPaint=-Infinity;
      function publish(){
        if(!current())return;
        clearTimeout(refreshTimer);refreshTimer=null;
        if(result.image.revision===count)return;
        result.image.revision=count;
        mosaic=result.image;
        lastPaint=performance.now();
        redraw();
      }
      async function fill(job){
        try{
          const item=await bitmap(id,job.entry,signal);
          if(!current())return;
          result.paint(job,item.image);count++;
          // A cache hit burst needs one repaint. A slow connection gets
          // the first available pixels immediately and bounded GPU uploads.
          if(refreshTimer===null)refreshTimer=setTimeout(publish,Math.max(0,lastPaint+REFRESH_MS-performance.now()));
        }catch{/* Leave the vector chart visible when this image failed. */}
        finally{
          // A failed base image must not block a valid overlapping inset.
          job.done=true;
          if(current())trim();
        }
      }
      while(queue.length||active.size){
        while(active.size<3){
          const next=queue.findIndex(job=>job.before.every(earlier=>earlier.done));
          if(next<0)break;
          const [job]=queue.splice(next,1);
          const work=fill(job).finally(()=>active.delete(work));
          active.add(work);
        }
        await Promise.race(active);
        if(!current())return;
      }
      report(count===0?'Could not load the aerial images.':
        count<list.rasters.length||list.truncated||list.partial?'Partial aerial coverage. Gaps show the vector chart.':
        'Chart imagery. Coverage and capture dates vary.');
      if(count)publish();
      else{mosaic=null;redraw()}
    }catch(error){
      if(request!==sequence)return;
      controller?.abort();clearTimeout(refreshTimer);refreshTimer=null;
      mosaic=null;report('Could not load the aerial images.');redraw();
    }finally{
      if(request===sequence){pending=null;controller=null;trim()}
    }
  }
  function draw(ctx,camera){
    focus=camera.center;
    if(!toggle.checked)return null;
    const current=state(),next=blocked(current);
    if(next!==reason){
      reason=next;
      // Remember only the most recent viewport while the layer is hidden.
      if(reason)cancel(true);
      if(!reason&&pending)load(...pending);
      else report(coverage);
    }
    if(!mosaic||reason)return null;
    const opacity=alpha.valueAsNumber/100;
    if(current.perspective)return {image:mosaic,opacity};
    const {canvas,west,north,width,height}=mosaic;
    const [x,y]=camera.screen([west,north]),[e,f]=camera.screen([west+width,north]),[g,h]=camera.screen([west,north-height]);
    ctx.save();ctx.globalAlpha=opacity;
    ctx.transform((e-x)/canvas.width,(f-y)/canvas.width,(g-x)/canvas.height,(h-y)/canvas.height,x,y);
    ctx.drawImage(canvas,0,0);ctx.restore();
    return null;
  }
  toggle.onchange=()=>{
    $('imagery-settings').hidden=!toggle.checked;
    if(toggle.checked)load(...view());
    else clear();
    redraw();
  };
  alpha.oninput=()=>{$('imagery-value').textContent=alpha.value+'%';redraw()};
  clear();
  return {draw,load,cancel,clear,get enabled(){return toggle.checked}};
}};
