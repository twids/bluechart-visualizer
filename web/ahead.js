/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Warm only the leading edge, never change the area used for Auto selection,
// feature picking, detail budgets, route checks or the current map statistics.
const ChartAhead=(()=>{
  function plan(from,to){
    if(!from||['scale','yaw','pitch','width','height'].some(k=>from[k]!==to[k]))return null;
    const dx=to.center[0]-from.center[0],dy=to.center[1]-from.center[1];
    const [w,s,e,n]=to.bounds(),spanX=e-w,spanY=n-s;
    const x=dx/spanX,y=dy/spanY;
    if(Math.hypot(dx,dy)*to.scale<6||Math.max(Math.abs(x),Math.abs(y))>.75)return null;
    const horizontal=Math.abs(x)>=Math.abs(y),step=horizontal?spanX*.24:spanY*.24;
    const b=horizontal?(x>0?[e,s,e+step,n]:[w-step,s,w,n]):
      (y>0?[w,n,e,n+step]:[w,s-step,e,s]);
    const box=[b[0],TerrainGrid.latitude(b[1]),b[2],TerrainGrid.latitude(b[3])];
    if(box[0]<-180||box[2]>180||box[1]<-85||box[3]>85)return null;
    const offset=.3/Math.max(Math.abs(x),Math.abs(y));
    return {box,next:new ChartView.Camera({...to,center:[to.center[0]+dx*offset,to.center[1]+dy*offset]})};
  }

  function create({clientId,terrain,busy,paint}){
    let previous=null,timer=null,job=null;
    function cancel(){
      clearTimeout(timer);job?.abort();job=null;
    }
    function clear(){cancel();previous=null}
    function disabled(){
      const link=navigator.connection;
      return document.hidden||link?.saveData||['slow-2g','2g'].includes(link?.effectiveType);
    }
    function queue(camera,data,generation,fishing,frame,coverage){
      cancel();
      const id=data.chart_id,level=data.stats?.effective_bits;
      const last=previous;
      previous={camera,id,level,fishing};
      if(disabled()||last?.id!==id||last.level!==level||last.fishing!==fishing||
         !id||data.coverage_clipped||data.warnings?.length||data.stats?.overview_cache||
         !(level>=18&&level<=24)||!data.features?.length)return;
      const target=plan(last.camera,camera);
      if(!target)return;
      const {box,next}=target;
      if(coverage&&(box[0]<coverage[0]||box[1]<coverage[1]||box[2]>coverage[2]||box[3]>coverage[3]))return;
      const request=new AbortController(),signal=request.signal;
      job=request;
      let attempts=0;
      async function start(){
        if(signal.aborted||disabled())return;
        if(busy()){
          if(++attempts<10)timer=setTimeout(start,140);
          return;
        }
        // Reuse the completed generation. The next main read supersedes
        // this work on the server, even if the HTTP abort arrives late.
        const params=new URLSearchParams({chart:id,bbox:box.join(','),bits:level,
          fishing:fishing?'1':'0',compact:1,prefetch:frame?'1':'warm',client:clientId,generation});
        try{
          const r=await fetch('/api/features?'+params,{signal,priority:'low'});
          if(signal.aborted||r.status!==200)return;
          if(frame){
            const strip=await r.json();
            if(!signal.aborted&&strip.chart_id===id&&!strip.coverage_clipped&&
               !strip.warnings?.length&&strip.stats?.effective_bits===level&&strip.features?.length){
              paint(frame,camera,box,strip.features);
            }
          }else{
            // The server has warmed its subdivision cache. The 3D view
            // also benefits from having the next DEM grid in the browser.
            const result=await r.json();
            if(result.warmed&&!signal.aborted&&!busy()&&!disabled())await terrain.prefetch(id,next,signal);
          }
        }catch{/* Speculative work must never interrupt the current map. */}
        finally{if(job===request)job=null}
      }
      timer=setTimeout(start,180);
    }
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clear()});
    return {queue,cancel,clear};
  }
  return {create,plan};
})();
if(typeof module!=='undefined')module.exports=ChartAhead;
