/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartCompare={create({shell,clientId,project,sort,redraw,open2D}) {
  const $=id=>document.getElementById(id);
  const {set}=ChartI18n;
  const toggle=$('compare-start'),select=$('compare-chart'),overlay=$('compare-overlay'),range=$('compare-split');
  const hits=new ChartFeatures.HitIndex();
  let active=false,other=null,request=0,controller=null,primary='',title='',choices=[],message='';
  const ratio=()=>range.valueAsNumber/100;
  function report(key){
    message=key;
    set('compare-status',key);
    $('compare-right').classList.toggle('compare-alert',!!key);
    if(key)set('compare-right',key);
    else $('compare-right').textContent=other?.title||'';
  }
  function position(){
    const left=String(range.valueAsNumber)+'%';
    overlay.style.setProperty('--split',left);
    $('compare-line').style.left=left;
    $('photo-markers').style.clipPath=active?'inset(0 '+(100-range.valueAsNumber)+'% 0 0)':'';
  }
  function cancel(){
    request++;controller?.abort();controller=null;
    hits.clear();
  }
  function stop(reason=''){
    active=false;other=null;cancel();overlay.hidden=true;
    toggle.setAttribute('aria-pressed','false');
    set(toggle,'Compare in 2D');report(reason);position();
    $('empty').hidden=true;
  }
  function options(charts,id,name){
    primary=id;title=name||id;
    const value=select.value;
    choices=charts.filter(c=>c.id!==id&&c.status!=='unreadable'&&c.role!=='overlay');
    select.replaceChildren(...choices.map(c=>new Option(c.title,c.id)));
    if(choices.some(c=>c.id===value))select.value=value;
    select.disabled=toggle.disabled=!choices.length||!id;
    if(active&&select.value!==value)stop('Choose a different chart to compare.');
    if(!choices.length)report('Two readable base charts are needed.');
    else if(!active&&!message)report('');
    $('compare-left').textContent=title;
  }
  async function load(bounds,bits,fishing){
    if(!active)return;
    cancel();const generation=request;
    const id=select.value;
    if(!id||id===primary){stop();redraw();return}
    const current=new AbortController();controller=current;
    other=null;report('Reading second chart…');
    try{
      const query=new URLSearchParams({chart:id,bbox:bounds.join(','),bits,fishing:fishing?'1':'0',
        compact:'1',client:clientId+'-compare',generation});
      const response=await fetch('/api/features?'+query,{signal:current.signal});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(request!==generation)return;
      if(data.chart_id!==id||!Array.isArray(data.features))throw Error();
      if(!data.features.length){report('No chart data on the right.');redraw();return}
      for(const f of data.features)f.projected=f.coords.map(project);
      other={id,title:data.chart_title||id,features:data.features,polygons:sort(data.features),
        speedAreas:ChartFeatures.speedAreas(data.features),
        experimentalSpeedAreas:ChartFeatures.experimentalSpeedAreas(data.features)};
      report(data.warnings?.length?'Second chart has decoding warnings.':'');
    }catch(error){
      if(current.signal.aborted||request!==generation)return;
      report('Could not read the second chart.');
    }
    redraw();
  }
  function draw(ctx,width,height,first,second){
    if(!active){first(true);return}
    const divider=width*ratio();
    hits.clear();
    ctx.save();ctx.beginPath();ctx.rect(0,0,divider,height);ctx.clip();first(divider>width/2);ctx.restore();
    ctx.save();ctx.beginPath();ctx.rect(divider,0,width-divider,height);ctx.clip();
    if(other)second(other,hits,divider<=width/2);
    else{
      if(divider<=width/2)$('speed-here').hidden=true;
      ctx.strokeStyle='#778b9340';ctx.lineWidth=1;ctx.beginPath();
      for(let x=divider-height;x<width;x+=16){ctx.moveTo(x,0);ctx.lineTo(x+height,height)}
      ctx.stroke();
    }
    ctx.restore();
  }
  function close(){stop();redraw()}
  toggle.onclick=()=>{
    if(active){close();return}
    if(!select.value)return;
    active=true;overlay.hidden=false;toggle.setAttribute('aria-pressed','true');set(toggle,'Stop comparing');
    report('Reading second chart…');position();shell.onMap();open2D();
  };
  select.onchange=()=>{if(active){other=null;report('Reading second chart…');open2D()}};
  $('compare-close').onclick=close;
  range.oninput=()=>{position();redraw()};
  return {options,load,draw,cancel,stop,hits,
    get active(){return active},
    get id(){return other?.id},
    right:(x,w)=>active&&x>=w*ratio()};
}};
