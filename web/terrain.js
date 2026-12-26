/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartTerrain = {create({enabled, getCamera, redraw, saveView}) {
  const $ = id=>document.getElementById(id);
  const target=$('chart'), toggle=$('show-relief'), status=$('terrain-status');
  const scale=$('height-scale'), depth=$('depth-scale'), coverage=$('show-coverage');
  const scenery=$('show-archipelago'), preference='bluechart.archipelago';
  // A device preference, independent of the shared camera and route preview.
  try{scenery.checked=localStorage.getItem(preference)!=='off'}catch{}
  const cache=new Map();
  let active=[], previous=[], renderer=null, chart=null, sequence=0, controller=null;
  let mode='surface', lost=false, visible=false, points=[], polygons=[], loading=null;
  let marks=new Map(),ready=false,stageFrame=null;
  const isOn=()=>enabled() && toggle.checked;
  function report(text,state,busy=false) {
    status.dataset.coverage=state;
    status.setAttribute('aria-busy',String(busy));
    ChartI18n.set(status,text);
  }
  function cancel(){
    sequence++;controller?.abort();controller=null;
    if(stageFrame!==null)cancelAnimationFrame(stageFrame);
    stageFrame=null;
    status.setAttribute('aria-busy','false');
  }
  function clear(){
    cancel();chart=null;active=[];previous=[];polygons=[];points=[];
    marks.clear();renderer?.clear();visible=false;ready=false;
    target.dataset.renderer='flat';
    report('Heights come from chart DEM where available.','none');
  }
  function fallback(reason) {
    visible=false;ready=false;marks.clear();target.dataset.renderer='flat';
    report(reason,'unavailable');
  }
  class ModuleUnavailable extends Error {}
  async function ensureRenderer(){
    if(lost)throw Error('WebGL unavailable');
    if(renderer)return renderer;
    if(!loading)loading=import('./relief.js').catch(error=>{
      // A tab can outlive the versioned URL of a lazily loaded module.
      throw new ModuleUnavailable(error.message);
    }).then(module=>{
      renderer=module.createRelief({
        onLoss(){
          lost=true;cancel();fallback('WebGL unavailable · chart plane.');redraw();
        },
        onRestore(){
          lost=false;renderer?.clear();active=[];previous=[];
          if(chart)load(chart);
        }
      });
      return renderer;
    }).finally(()=>{loading=null});
    return loading;
  }
  function prepare(){
    // Load the bundled engine in parallel with the viewport request.
    // load() handles unsupported hardware and the chart-plane fallback.
    if(isOn()&&!lost&&!renderer&&!loading)ensureRenderer().catch(()=>{});
  }
  async function read(id,tile,signal,priority='auto') {
    const key=id+':'+tile.key;
    if(cache.has(key)){
      const grid=cache.get(key);
      cache.delete(key);cache.set(key,grid);
      return grid;
    }
    const query=new URLSearchParams({chart:id,bbox:tile.bounds.join(','),size:tile.size});
    const response=await fetch('/api/terrain?'+query,{signal,priority});
    if(!response.ok)throw Error('Terrain unavailable');
    const data=await response.json();
    if(data.chart_id && data.chart_id!==id)throw Error('Chart changed');
    if(!data.available && !data.elevations_m)Object.assign(data,{
      width:2,height:2,elevations_m:[null,null,null,null],bounds:tile.bounds
    });
    if(!TerrainGrid.valid(data))throw Error('Invalid terrain grid');
    if(!signal.aborted){
      cache.set(key,data);
      while(cache.size>40)cache.delete(cache.keys().next().value);
    }
    return data;
  }
  async function load(id,areas=polygons,items=points) {
    cancel();
    const request=sequence;
    if(chart!==id){renderer?.clear();active=[];previous=[];ready=false}
    chart=id;polygons=areas;points=items;
    if(!id||!isOn()){
      active=[];previous=[];renderer?.clear();ready=false;
      report(enabled()?'Chart plane · relief disabled.':'Heights appear in 3D view.','disabled');
      return;
    }
    const camera=getCamera();
    const tiles=TerrainGrid.plan(camera);
    if(!tiles.length||!items.length){
      ready=false;active=[];previous=[];renderer?.clear();
      report('No DEM heights in this area · chart plane.','none');redraw();return;
    }
    controller=new AbortController();
    const signal=controller.signal;
    report('Loading terrain and seabed…','loading',true);
    // Keep matching meshes on screen while the leading edge is read. The
    // plan is already sorted by distance from the centre of the camera.
    const retained=new Map(active.map(t=>[t.key,t.grid]));
    const complete=new Map(),shown=new Set(),pending=[];
    for(const t of tiles){
      if(retained.has(t.key)){
        complete.set(t.key,{...t,grid:retained.get(t.key)});shown.add(t.key);
      }else pending.push(t);
    }
    active=[...complete.values()];previous=active;
    ready=active.length>0;
    let next=0,failed=0,engineReady=false,finished=false;
    function scheduleStage(){
      if(engineReady&&!signal.aborted&&stageFrame===null)stageFrame=requestAnimationFrame(publish);
    }
    function publish(){
      stageFrame=null;
      if(signal.aborted||request!==sequence||!isOn())return;
      const received=tiles.map(t=>complete.get(t.key)).filter(Boolean);
      const waiting=received.filter(t=>t.grid.available&&!shown.has(t.key));
      // Giving the centre its own frame avoids one large initial mesh build.
      const count=shown.size?3:2;
      for(const entry of waiting.slice(0,count))shown.add(entry.key);
      previous=received.filter(t=>!t.grid.available||shown.has(t.key));
      active=previous.filter(t=>t.grid.available);
      ready=active.length>0;
      if(waiting.length>count)scheduleStage();
      else if(finished)finish(previous,failed);
      if(waiting.length||finished||coverage.checked)redraw();
    }
    async function worker(){
      while(next<pending.length&&!signal.aborted){
        const tile=pending[next++];
        try{
          const grid=await read(id,tile,signal);
          if(signal.aborted)return;
          complete.set(tile.key,{...tile,grid});
        }catch(error){
          if(signal.aborted)return;
          failed++;
          // Display the gap, but allow a transient failure to be retried.
          complete.set(tile.key,{...tile,grid:{bounds:tile.bounds,width:2,height:2,available:0,
            elevations_m:[null,null,null,null]}});
        }
        scheduleStage();
      }
    }
    if(!pending.length&&renderer&&!lost){finish(active,0);return}
    const reads=Promise.all([worker(),worker()]);
    try{await ensureRenderer()}
    catch(error){
      if(request===sequence){
        cancel();
        fallback(error instanceof ModuleUnavailable?'Could not load 3D. Reload the page to try again.':'WebGL unavailable · chart plane.');
        redraw();
      }
      return;
    }
    if(signal.aborted)return;
    engineReady=true;
    if(complete.size>shown.size)scheduleStage();
    await reads;
    if(signal.aborted)return;
    finished=true;scheduleStage();
  }
  function finish(complete,failed){
    controller=null;
    if(!ready){
      renderer?.clear();
      report(failed?'Heights unavailable here · chart plane.':'No DEM heights in this area · chart plane.',failed?'unavailable':'none');
    }else{
      const partial=failed||complete.some(t=>t.grid.available<t.grid.width*t.grid.height);
      const spacing=active.flatMap(t=>t.grid.source_spacing_m||[]).filter(Number.isFinite);
      let label=partial?'Partial DEM · gaps on chart plane':'Chart DEM';
      if(spacing.length)label+=' · ~'+Math.round(Math.max(...spacing))+' m source spacing';
      report(label,partial?'partial':'full');
    }
  }
  function showGaps(ctx,camera){
    if(!coverage.checked)return;
    ctx.save();ctx.fillStyle='rgba(170,89,28,.32)';
    // Coalesce missing cells in a row before projection. Only a diagnostic
    // overlay, never substitute zero for a missing elevation.
    for(const {grid} of previous){
      const {width:w,height:h,elevations_m:z,bounds:b}=grid;
      const p=(x,y)=>[b[0]+x/(w-1)*(b[2]-b[0]),TerrainGrid.mercator(b[3]-y/(h-1)*(b[3]-b[1]))];
      for(let j=0;j<h-1;j++){
        let start=-1;
        for(let i=0;i<w;i++){
          const k=j*w+i;
          const missing=i<w-1&&(z[k]==null||z[k+1]==null||z[k+w]==null||z[k+w+1]==null);
          if(missing && start<0)start=i;
          if(!missing && start>=0){
            for(const path of camera.paths([p(start,j),p(i,j),p(i,j+1),p(start,j+1)],true)){
              ctx.beginPath();for(const point of path)ctx.lineTo(...point);ctx.fill();
            }
            start=-1;
          }
        }
      }
    }
    ctx.restore();
  }
  function draw(ctx,camera,layers,aerial=null,moving=false){
    marks.clear();visible=false;target.dataset.renderer='flat';
    if(!isOn())return;
    const photo=!!aerial?.opacity;
    if(scenery.disabled!==photo){
      scenery.disabled=photo;
      ChartI18n.set('archipelago-note',photo?'Paused while aerial images are visible':'Reflections, greenery and stylised houses');
    }
    if(renderer && !lost && ready){
      try{
        marks=renderer.render(ctx,camera,active,polygons,points,{
          ...layers, aerial, moving, bottom:mode==='seabed', heightScale:+scale.value,
          scenery:scenery.checked&&mode==='surface'&&!photo,
          depthScale:+depth.value, night:document.documentElement.dataset.theme==='dark'
        });
        visible=true;target.dataset.renderer='webgl';
      }catch(error){
        console.warn('Terrain renderer fell back to the chart plane',error);
        fallback('WebGL unavailable · chart plane.');
      }
    }
    showGaps(ctx,camera);
  }
  function configure({view,exaggeration,bathymetry,relief}={}){
    mode=view==='seabed'?'seabed':'surface';
    if([true,false].includes(relief))toggle.checked=relief;
    if(Number.isFinite(exaggeration)&&exaggeration>=1&&exaggeration<=10)scale.value=String(exaggeration);
    if(Number.isFinite(bathymetry)&&bathymetry>=1&&bathymetry<=10)depth.value=String(bathymetry);
    $('mode-surface').setAttribute('aria-pressed',String(mode==='surface'));
    $('mode-seabed').setAttribute('aria-pressed',String(mode==='seabed'));
    $('height-value').textContent=scale.value+'×';
    $('depth-value').textContent=depth.value+'×';
    $('depth-control').hidden=mode!=='seabed';
    $('archipelago-option').hidden=mode!=='surface';
    $('contour-key').hidden=mode!=='seabed'||!toggle.checked;
    for (const id of ['mode-surface','mode-seabed'])$(id).disabled=!toggle.checked;
    $('relief-options').hidden=!toggle.checked;
  }
  const state=()=>({view:mode,exaggeration:+scale.value,bathymetry:+depth.value,relief:toggle.checked});
  function change(view=mode){
    configure({view});saveView();redraw();
  }
  $('mode-surface').onclick=()=>change('surface');
  $('mode-seabed').onclick=()=>change('seabed');
  scale.oninput=depth.oninput=()=>change();
  coverage.onchange=()=>redraw();
  scenery.onchange=()=>{
    try{localStorage.setItem(preference,scenery.checked?'on':'off')}catch{}
    redraw();
  };
  toggle.onchange=()=>{configure({view:mode});saveView();if(chart)load(chart);redraw()};
  configure();
  async function transect(id,positions,signal) {
    const points=positions.map(sample=>({...sample,depth:null}));
    const tiles=TerrainGrid.along(points);
    let spacing=0;
    async function worker(){
      while(tiles.length&&!signal.aborted){
        const tile=tiles.shift();
        try{
          const data=await read(id,tile,signal);
          if(!data.available)continue;
          const [w,s,e,n]=data.bounds;
          spacing=Math.max(spacing,...(data.source_spacing_m||[]).filter(Number.isFinite),
            TerrainGrid.metres((s+n)/2)*(e-w)/(data.width-1),111320*(n-s)/(data.height-1));
          for(const sample of tile.samples){
            const z=TerrainGrid.sample(data,...sample.coord);
            // Positive terrain is not a water depth. Leave breaks in the line.
            if(z!==null&&z<0)sample.depth=-z;
          }
        }catch(e){if(signal.aborted)throw e}
      }
    }
    await Promise.all([worker(),worker()]);
    return {points,spacing};
  }
  async function prefetch(id,next,signal){
    if(!isOn()||id!==chart||!ready||lost||signal.aborted)return;
    const extra=TerrainGrid.plan(next).find(t=>!cache.has(id+':'+t.key));
    if(extra)await read(id,extra,signal,'low');
  }
  return {load,draw,clear,cancel,configure,state,transect,prefetch,prepare,
    get ready(){return ready&&isOn()&&!lost},
    symbol:f=>marks.get(f),
    offset:(p,anchor)=>visible?renderer.offset(p,anchor):0,
    pick:(x,y)=>visible?renderer.pick(x,y):null,
    sampleAt:coord=>visible?renderer.sampleAt(coord):null,
    get seabed(){return visible&&mode==='seabed'},
    get visible(){return visible}
  };
}};
