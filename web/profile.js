/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartProfile = {create({terrain,screen,locate,onOpen}) {
  const $=id=>document.getElementById(id);
  const {set,attr}=ChartI18n;
  const panel=$('profile'),svg=$('profile-graph'),range=$('profile-cursor'),target=$('profile-target');
  let track=null,coords=null,chart='',observations=null,model=null,loading=false,controller=null;
  let cursor=null,highlight=null,plot=null;
  let samples=[],gaps=null;
  function element(tag,attrs={},text){
    const node=document.createElementNS(svg.namespaceURI,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    if(text!=null)node.textContent=String(text);
    svg.append(node);
    return node;
  }
  function position(){
    target.hidden=true;
    if(panel.hidden||!track)return;
    const [x,y]=screen(track.at(track.nm*range.valueAsNumber/range.max));
    const map=$('map');
    if(!Number.isFinite(x+y)||x<0||y<0||x>map.clientWidth||y>map.clientHeight)return;
    target.style.left=x+'px';target.style.top=y+'px';target.hidden=false;
  }
  function readout(){
    if(!plot||!track||panel.hidden)return;
    const nm=track.nm*range.valueAsNumber/range.max,x=plot.x(nm);
    cursor.setAttribute('x1',x);cursor.setAttribute('x2',x);
    const points=plot.points,entry=points[Math.round((points.length-1)*range.valueAsNumber/range.max)];
    // Highlight individual measurements only in the vicinity of the cursor.
    // The projected along-track position and true lateral offset are distinct.
    let nearest=null,dist=Infinity;
    for(const p of observations||[]){
      const difference=Math.abs(plot.x(p.nm)-x);
      if(difference<=9&&difference<dist&&Math.abs(nm-p.nm)*1852<=50){dist=difference;nearest=p}
    }
    $('profile-distance').textContent=nm.toFixed(2)+' NM';
    if(entry?.depth!=null)set('profile-model','Model ≈ {n} m',{n:entry.depth.toFixed(1)});
    else set('profile-model',loading?'Loading model…':'No model depth');
    highlight.setAttribute('visibility',nearest?'visible':'hidden');
    if(nearest){
      highlight.setAttribute('cx',plot.x(nearest.nm));highlight.setAttribute('cy',plot.y(nearest.depth));
      set('profile-sounding','{n} m sounding at {nm} NM · {offset} m off route',{
        n:nearest.depth.toFixed(1),nm:nearest.nm.toFixed(2),offset:Math.round(nearest.offset)});
    }else set('profile-sounding','No sounding here');
    attr(range,'aria-valuetext','{nm} NM · {model} · {sounding}',{
      nm:nm.toFixed(2),model:$('profile-model').textContent,sounding:$('profile-sounding').textContent});
    position();
  }
  function render(){
    if(!track||panel.hidden)return;
    const width=svg.clientWidth,height=svg.clientHeight;
    if(width<90||height<50)return;
    svg.replaceChildren();
    // Either the model or the route polygons may finish first. Always apply
    // the latest shoreline to this chart without mutating cached DEM data.
    const points=(model?.points||[]).map((p,i)=>gaps?.land.has(i)?{...p,depth:null}:p);
    const soundings=observations||[];
    const left=38,right=width-13,top=11,base=height-22;
    const max=[...points,...soundings].reduce((z,p)=>Math.max(z,p.depth||0),1);
    const interval=max<=6?2:max<=15?5:max<=30?10:max<=60?20:Math.ceil(max/30)*10;
    const bottom=Math.max(interval*2,Math.ceil(max/interval)*interval);
    const x=nm=>left+nm/track.nm*(right-left);
    const y=depth=>top+depth/bottom*(base-top);
    plot={x,y,points};
    element('rect',{x:left,y:top,width:right-left,height:base-top,class:'profile-bg'});
    for(let depth=0;depth<=bottom;depth+=interval){
      element('line',{x1:left,x2:right,y1:y(depth),y2:y(depth),class:'axis'});
      element('text',{x:left-6,y:y(depth)+4,'text-anchor':'end'},depth+(depth===0?' m':''));
    }
    const ticks=width<480?2:4;
    for(let i=0;i<=ticks;i++){
      const nm=track.nm*i/ticks;
      const label=i===0?'0':nm.toFixed(track.nm<5?2:1)+(i===ticks?' NM':'');
      element('text',{x:x(nm),y:height-4,'text-anchor':i===0?'start':i===ticks?'end':'middle'},label);
    }
    // Draw separate paths for contiguous samples. Neither a gap in the DEM
    // nor the distance between isolated chart observations is interpolated.
    let path=[];
    function finish(){
      if(path.length>1){
        const d=path.map((p,i)=>(i?'L':'M')+x(p.nm)+' '+y(p.depth)).join('');
        element('path',{d:d+'L'+x(path.at(-1).nm)+' '+base+'H'+x(path[0].nm)+'Z',class:'profile-fill'});
        element('path',{d,class:'profile-line'});
      }else if(path.length===1)element('circle',{cx:x(path[0].nm),cy:y(path[0].depth),r:2,class:'model-dot'});
      path=[];
    }
    for(const [i,p] of points.entries()){
      if(gaps?.breaks.has(i))finish();
      if(p.depth!=null)path.push(p);else finish();
    }
    finish();
    // Bound SVG node count on unusually dense charts. Preserve each pixel's
    // shallowest and deepest dot. All observations remain in the readout.
    const columns=new Map();
    for(const p of soundings){
      const col=Math.round(x(p.nm)),pair=columns.get(col)||[p,p];
      if(p.depth<pair[0].depth)pair[0]=p;
      if(p.depth>pair[1].depth)pair[1]=p;
      columns.set(col,pair);
    }
    for(const pair of columns.values())for(const p of new Set(pair)){
      element('circle',{cx:x(p.nm),cy:y(p.depth),r:3,class:'profile-dot'});
    }
    cursor=element('line',{x1:left,x2:left,y1:top-4,y2:base+2,class:'cursor-line'});
    highlight=element('circle',{r:5.5,class:'profile-highlight',visibility:'hidden'});
    const values={count:soundings.length,n:Math.round(model?.spacing||0)};
    if(loading)set('profile-status','Reading depth model…');
    else if(!observations)set('profile-status','Detailed chart soundings unavailable.');
    else if(!points.some(p=>p.depth!=null))set('profile-status',values.count===1?
      '1 nearby sounding · no model depths':'{count} nearby soundings · no model depths',{count:values.count});
    else set('profile-status',values.count===1?'1 nearby sounding · model grid ≈ {n} m':
      '{count} nearby soundings · model grid ≈ {n} m',values);
    readout();
  }
  function cancel(){
    controller?.abort();controller=null;loading=false;
  }
  async function fetchModel(){
    cancel();
    if(panel.hidden||!track||!chart||chart==='auto'){render();return}
    const request=new AbortController();controller=request;loading=true;render();
    try{
      const data=await terrain.transect(chart,samples,request.signal);
      if(!request.signal.aborted)model=data;
    }catch{if(!request.signal.aborted)model=null}
    if(!request.signal.aborted){controller=null;loading=false;render()}
  }
  function bind(points,id,features){
    if(!points||points.length<2||points.length>ChartVoyages.MAX_POINTS){clear();return}
    const changed=coords!==points||id!==chart;
    if(changed){
      const fraction=range.valueAsNumber/range.max;
      cancel();coords=points;chart=id;track=ChartProfileData.track(points);model=null;observations=null;
      if(!track?.nm){clear();return}
      gaps=null;
      samples=ChartProfileData.samples(track,Math.min(640,Math.ceil(track.nm*1852/20)+1));
      range.max=String(Math.max(1000,Math.ceil(track.nm*1852/10)));
      range.value=panel.hidden?'0':String(Math.round(fraction*range.max));
    }
    if(features){
      observations=ChartProfileData.soundings(track,features,50);
      gaps=ChartProfileData.landGaps(samples,features);
    }
    $('open-profile').disabled=false;$('route-profile').hidden=false;
    if(changed&&!panel.hidden)fetchModel();else render();
    return observations;
  }
  function resolve(id){
    // An Auto viewport can resolve after a GPX import or a chart switch.
    // Once a detailed route read has succeeded, its own source takes priority.
    if(coords&&!observations&&id!==chart)bind(coords,id);
  }
  function close(){
    cancel();panel.hidden=true;target.hidden=true;plot=null;
  }
  function clear(){
    close();coords=null;track=null;chart='';model=null;observations=null;gaps=null;samples=[];
    $('route-profile').hidden=true;$('open-profile').disabled=true;
  }
  function open(){
    if(!track)return;
    onOpen();panel.hidden=false;
    if(model)render();else fetchModel();
    range.focus({preventScroll:true});
  }
  $('open-profile').onclick=$('route-profile').onclick=open;
  $('profile-close').onclick=close;
  $('profile-locate').onclick=()=>{if(track)locate(track.at(track.nm*range.valueAsNumber/1000))};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden&&!e.defaultPrevented&&!document.querySelector('dialog[open]'))close()});
  document.addEventListener('chartlanguagechange',render);
  new ResizeObserver(render).observe(svg);
  range.oninput=readout;
  return {bind,resolve,clear,close,position,get visible(){return !panel.hidden}};
}};
