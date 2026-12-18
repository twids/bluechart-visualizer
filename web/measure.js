/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartMeasure = {create({shell,redraw,onStart,project}) {
  const $=id=>document.getElementById(id);
  const {set}=ChartI18n;
  const start=$('measure-start'),bar=$('measure-bar'),summary=$('measure-summary');
  const undo=$('measure-undo'),done=$('measure-finish');
  const ink='#772983',points=[];
  let picking=false,view=null;
  const active=()=>picking||points.length>0;
  const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=85;
  const number=(n,decimals)=>n.toFixed(decimals).replace('.',ChartI18n.language==='sv'?',':'.');
  const distance=nm=>number(nm,nm<.1?3:2)+' NM ('+Math.round(nm*1852)+' m)';
  const bearing=course=>course==null?'—':String(Math.round(course)%360).padStart(3,'0')+'°T';

  // Keep the uncommitted leg off the chart canvas. Mouse movement never
  // redraws the terrain or changes the reading announced by the status bar.
  function svg(tag,attrs){
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
    return node;
  }
  const preview=svg('svg',{id:'measure-preview','aria-hidden':'true',width:'100%',height:'100%'});
  Object.assign(preview.style,{display:'none',position:'absolute',inset:'0',pointerEvents:'none'});
  const guide=svg('path',{fill:'none',stroke:ink,'stroke-width':2,'stroke-dasharray':'4 5'});
  const label=svg('text',{fill:ink,stroke:'#fff','stroke-width':3,'paint-order':'stroke',
    'stroke-linejoin':'round','font-size':13,'font-weight':700});
  preview.append(guide,label);
  $('chart').after(preview);
  function hover(p){
    if(!picking||!view||!points.length||points.length===ChartVoyages.MAX_POINTS||!valid(p)){
      preview.style.display='none';
      return;
    }
    const pair=[points.at(-1),p],leg=ChartVoyages.stats(pair).legs[0];
    const projected=pair.map(project),[x,y]=view.screen(projected[1]);
    if(!leg.nm||!Number.isFinite(x)||!Number.isFinite(y))return hover(null);
    const right=x>view.width/2;
    const path=view.paths(projected)[0];
    if(!path)return hover(null);
    guide.setAttribute('d','M'+path.join(' L'));
    label.setAttribute('x',x+(right?-12:12));
    label.setAttribute('y',y<33?y+26:y-14);
    label.setAttribute('text-anchor',right?'end':'start');
    set(label,'{distance} · {bearing}',{distance:distance(leg.nm),bearing:bearing(leg.course)});
    preview.style.display='block';
  }
  function render(){
    hover(null);
    start.setAttribute('aria-pressed',String(picking));
    set(start,picking?'Stop measuring':active()?'New measurement':'Measure distance');
    bar.hidden=summary.hidden=!active();
    undo.hidden=!picking;
    undo.disabled=!points.length;
    done.disabled=points.length<2;
    set(done,picking?'Finish':'Continue');
    let key=points.length?'Choose the next point.':'Choose a start point.',values;
    if(points.length>=2){
      const {legs,nm}=ChartVoyages.stats(points),leg=legs.at(-1);
      key=legs.length===1?'{distance} · {bearing}':'Total {total} · Last leg {leg} · {bearing}';
      values={distance:distance(nm),total:distance(nm),leg:distance(leg.nm),bearing:bearing(leg.course)};
    }
    set(summary,key,values);
    set('measure-text',picking&&points.length===ChartVoyages.MAX_POINTS?'A maximum of 2,000 points is supported.':key,values);
  }
  function begin(resume){
    onStart();
    if(!resume)points.length=0;
    picking=true;
    shell.onMap();
    render();
    redraw();
  }
  function pick(p){
    if(!picking||!valid(p)||points.length===ChartVoyages.MAX_POINTS)return;
    if(points.length&&!ChartVoyages.stats([points.at(-1),p]).nm)return;
    points.push(p.slice());
    render();
    redraw();
  }
  function clear(){
    if(!active())return;
    points.length=0;
    picking=false;
    render();
    redraw();
  }
  function finish(){
    if(!picking)return;
    if(points.length<2)return clear();
    picking=false;
    render();
    redraw();
  }
  function draw(ctx,camera){
    view=camera;
    hover(null);
    if(!points.length)return;
    const projected=points.map(project);
    ctx.save();
    ctx.beginPath();
    for(const path of camera.paths(projected)){
      path.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    }
    ctx.lineJoin='round';
    ctx.lineCap='round';
    ctx.setLineDash([9,7]);
    ctx.strokeStyle='#fff';
    ctx.lineWidth=5;
    ctx.stroke();
    ctx.strokeStyle=ink;
    ctx.lineWidth=2.5;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth=2;
    ctx.strokeStyle='#fff';
    ctx.fillStyle=ink;
    projected.forEach((p,i)=>{
      const [x,y]=camera.screen(p);
      if(!Number.isFinite(x)||!Number.isFinite(y))return;
      ctx.beginPath();
      if(i===projected.length-1){
        ctx.moveTo(x,y-8);ctx.lineTo(x+8,y);ctx.lineTo(x,y+8);ctx.lineTo(x-8,y);
        ctx.closePath();
      }else ctx.arc(x,y,i?4:6,0,Math.PI*2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }
  start.onclick=()=>picking?finish():begin(false);
  done.onclick=()=>picking?finish():begin(true);
  undo.onclick=()=>{
    if(!picking||!points.length)return;
    points.pop();
    render();
    redraw();
  };
  $('measure-clear').onclick=clear;
  document.addEventListener('chartlanguagechange',render);
  render();
  return {get picking(){return picking},get active(){return active()},pick,draw,clear,finish,hover};
}};
