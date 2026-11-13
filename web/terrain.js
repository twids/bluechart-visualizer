/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartTerrain={create({project,redraw,enabled,getBounds}){
 const toggle=document.getElementById('show-relief'),scale=document.getElementById('height-scale'),status=document.getElementById('terrain-status');
 let grid=null,chart=null,sequence=0,controller=null;
 const active=()=>enabled()&&toggle.checked;
 function clear(){++sequence;controller?.abort();grid=null;chart=null;status.textContent='Heights come from chart DEM where available.'}
 async function load(id,bounds=getBounds()){
  chart=id;const request=++sequence;controller?.abort();
  if(!active()||!id){grid=null;status.textContent=enabled()?'Chart plane · relief disabled.':'Heights appear in 3D view.';return}
  controller=new AbortController();status.textContent='Loading terrain and seabed…';
  try{
   const response=await fetch(`/api/terrain?chart=${encodeURIComponent(id)}&bbox=${bounds.join(',')}`,{signal:controller.signal});const data=await response.json();
   if(request!==sequence)return;if(!response.ok)throw Error(data.error||'Terrain unavailable');
   grid=data.available?data:null;
   status.textContent=grid?'Terrain & seabed · chart DEM':'No DEM heights in this area · chart plane.';
   redraw();
  }catch(e){if(request!==sequence||e.name==='AbortError')return;grid=null;status.textContent='Heights unavailable here · chart plane.';redraw()}
 }
 function color(z,light){
  const a=z<0?Math.min(1,-z/100):Math.min(1,z/200);
  const near=z<0?[167,218,229]:[189,197,148],far=z<0?[32,85,125]:[105,121,77];
  return `rgb(${near.map((c,i)=>Math.round(Math.max(0,Math.min(255,(c+(far[i]-c)*a)*light)))).join(',')})`;
 }
 function draw(ctx,camera){
  if(!active()||!grid)return;
  const {width:w,height:h,bounds:b,elevations_m:heights}=grid,exaggeration=Number(scale.value);
  const lat=(b[1]+b[3])/2,units=1/(111320*Math.cos(lat*Math.PI/180));
  const points=heights.map((z,i)=>{
   if(z===null)return null;const x=i%w,y=Math.floor(i/w),p=project([b[0]+(b[2]-b[0])*x/(w-1),b[3]-(b[3]-b[1])*y/(h-1)]);
   const xyz=[p[0],p[1],z*units*exaggeration],screen=camera.screen(xyz);
   const dy=-(p[0]-camera.center[0])*camera.yawSin-(p[1]-camera.center[1])*camera.yawCos;
   return {xyz,screen,z,depth:dy*camera.sin+xyz[2]*camera.cos};
  });
  const triangles=[];
  for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
   const i=y*w+x;
   for(const indices of [[i,i+1,i+w],[i+1,i+w+1,i+w]]){
    const tri=indices.map(n=>points[n]);if(tri.some(p=>!p||!Number.isFinite(p.screen[0])))continue;
    const [a,b,c]=tri,ab=b.xyz.map((v,j)=>v-a.xyz[j]),ac=c.xyz.map((v,j)=>v-a.xyz[j]);
    let n=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];if(n[2]<0)n=n.map(v=>-v);
    const length=Math.hypot(...n)||1,light=.7+.35*Math.max(0,(-.4*n[0]+.3*n[1]+.86*n[2])/length);
    triangles.push({tri,depth:(a.depth+b.depth+c.depth)/3,fill:color((a.z+b.z+c.z)/3,light)});
   }
  }
  triangles.sort((a,b)=>a.depth-b.depth);
  ctx.save();ctx.lineWidth=.4;
  for(const {tri,fill} of triangles){ctx.beginPath();tri.forEach((p,i)=>i?ctx.lineTo(...p.screen):ctx.moveTo(...p.screen));ctx.closePath();ctx.fillStyle=fill;ctx.strokeStyle=fill;ctx.fill();ctx.stroke()}
  ctx.restore();
 }
 toggle.onchange=()=>{if(chart)load(chart);redraw()};
 scale.oninput=()=>{document.getElementById('height-value').textContent=`${scale.value}×`;redraw()};
 return {load,draw,clear};
}};
