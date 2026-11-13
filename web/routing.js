/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartRouting=(()=>{
 // Great-circle distance in nautical miles.
 function distanceNm(a,b){
  const rad=Math.PI/180,p1=a[1]*rad,p2=b[1]*rad,dp=(b[1]-a[1])*rad,dl=(b[0]-a[0])*rad;
  const h=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 2*6371008.8*Math.asin(Math.sqrt(Math.min(1,h)))/1852;
 }
 // Soundings are sparse points, so this reports nearby observations only.
 function nearbySoundings(features,route,radius=50){
  if(!Array.isArray(route)||route.length<2||!Number.isFinite(radius)||radius<0)return {count:0};
  let count=0,min=Infinity,nearest=Infinity;
  for(const f of features){
   if(f.kind!=='point'||![0x10300,0x10301,0x10302].includes(f.type)||!Number.isFinite(f.depth_m)||f.depth_m<0||!Array.isArray(f.coords?.[0]))continue;
   const [lon,lat]=f.coords[0];if(!Number.isFinite(lon)||!Number.isFinite(lat))continue;
   const sx=111320*Math.cos(lat*Math.PI/180),sy=111320;let best=Infinity;
   for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i];if(!a?.every(Number.isFinite)||!b?.every(Number.isFinite))continue;
    const ax=(a[0]-lon)*sx,ay=(a[1]-lat)*sy,bx=(b[0]-lon)*sx,by=(b[1]-lat)*sy,dx=bx-ax,dy=by-ay;
    const t=dx||dy?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy))):0;
    best=Math.min(best,Math.hypot(ax+t*dx,ay+t*dy));
   }
   if(best<=radius){count++;if(f.depth_m<min){min=f.depth_m;nearest=best}}
  }
  return count?{count,depth:min,distance:nearest}:{count:0};
 }
 class Heap{
  constructor(){this.a=[]}
  push(value,priority){const a=this.a,item={value,priority};a.push(item);let i=a.length-1;while(i){const p=(i-1)>>1;if(a[p].priority<=priority)break;a[i]=a[p];i=p}a[i]=item}
  pop(){const a=this.a,top=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let c=i*2+1;if(c+1<a.length&&a[c+1].priority<a[c].priority)c++;if(a[c].priority>=last.priority)break;a[i]=a[c];i=c}a[i]=last}return top}
  get length(){return this.a.length}
 }
 // A* with a modest penalty near obstacles. The input grid must already include
 // the desired exclusion margin. Diagonal movement cannot cut blocked corners.
 function findPath(blocked,width,height,start,end){
  const n=width*height;if(blocked.length!==n||start<0||end<0||start>=n||end>=n)throw Error('Invalid route grid');
  if(blocked[start]||blocked[end])throw Error('Start or destination is too close to land or a mapped obstacle.');
  const clearance=new Uint8Array(n);clearance.fill(255);const queue=new Int32Array(n);let head=0,tail=0;
  for(let i=0;i<n;i++)if(blocked[i]){clearance[i]=0;queue[tail++]=i}
  while(head<tail){const u=queue[head++],x=u%width,y=(u/width)|0,d=clearance[u]+1;if(d>6)continue;
   for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){const a=x+dx,b=y+dy;if(a<0||b<0||a>=width||b>=height)continue;const v=b*width+a;if(clearance[v]>d){clearance[v]=d;queue[tail++]=v}}
  }
  const g=new Float64Array(n);g.fill(Infinity);const parent=new Int32Array(n);parent.fill(-1);const closed=new Uint8Array(n),heap=new Heap();g[start]=0;
  const ex=end%width,ey=(end/width)|0,heuristic=(x,y)=>Math.hypot(ex-x,ey-y);heap.push(start,heuristic(start%width,(start/width)|0));
  while(heap.length){const u=heap.pop().value;if(closed[u])continue;if(u===end){const path=[];for(let p=u;p!==-1;p=parent[p])path.push(p);return path.reverse()}closed[u]=1;
   const x=u%width,y=(u/width)|0;
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=width||yy>=height)continue;const v=yy*width+xx;if(blocked[v]||closed[v]||dx&&dy&&(blocked[y*width+xx]||blocked[yy*width+x]))continue;
    const cost=(dx&&dy?Math.SQRT2:1)*(1+Math.max(0,6-clearance[v])*.12),next=g[u]+cost;
    if(next<g[v]){g[v]=next;parent[v]=u;heap.push(v,next+heuristic(xx,yy))}
   }
  }
  throw Error('No route found within the inspected area.');
 }
 function bounds(start,end){
  const lat=(start[1]+end[1])/2,lonScale=111320*Math.cos(lat*Math.PI/180),latScale=111320;
  const dx=Math.abs(end[0]-start[0])*lonScale,dy=Math.abs(end[1]-start[1])*latScale;
  if(!Number.isFinite(dx+dy)||Math.abs(lat)>80||start.some(p=>!Number.isFinite(p))||end.some(p=>!Number.isFinite(p)))throw Error('Invalid route points.');
  const pad=Math.max(500,Math.min(2000,Math.hypot(dx,dy)*.35));
  return [Math.min(start[0],end[0])-pad/lonScale,Math.min(start[1],end[1])-pad/latScale,Math.max(start[0],end[0])+pad/lonScale,Math.max(start[1],end[1])+pad/latScale];
 }
 function simplifyPath(blocked,width,path){
  function visible(a,b){
   let x=a%width,y=(a/width)|0;const ex=b%width,ey=(b/width)|0,dx=ex-x,dy=ey-y,sx=Math.sign(dx),sy=Math.sign(dy),ax=Math.abs(dx),ay=Math.abs(dy);
   let tx=ax?0.5/ax:Infinity,ty=ay?0.5/ay:Infinity;const ix=ax?1/ax:Infinity,iy=ay?1/ay:Infinity;
   while(x!==ex||y!==ey){
    if(Math.abs(tx-ty)<1e-10){if(blocked[y*width+x+sx]||blocked[(y+sy)*width+x])return false;x+=sx;y+=sy;tx+=ix;ty+=iy}
    else if(tx<ty){x+=sx;tx+=ix}else{y+=sy;ty+=iy}
    if(blocked[y*width+x])return false;
   }return true;
  }
  if(path.length<3)return path.slice();const result=[path[0]];let i=0;
  while(i<path.length-1){let j=path.length-1;while(j>i+1&&!visible(path[i],path[j]))j--;result.push(path[j]);i=j}
  return result;
 }
 // Draw chart features into a conservatively buffered grid; no depth or water
 // coverage is inferred from the chart renderer's colours.
 function buildRoute(features,bbox,start,end,makeCanvas,clearanceM=10){
  if(!Number.isFinite(clearanceM)||clearanceM<0||clearanceM>100)throw Error('Invalid route margin.');
  const lat=(bbox[1]+bbox[3])/2,sx=111320*Math.cos(lat*Math.PI/180),sy=111320;
  const widthM=(bbox[2]-bbox[0])*sx,heightM=(bbox[3]-bbox[1])*sy,cell=Math.max(2,widthM/1400,heightM/1400);
  if(cell>100)throw Error('Route area is too large to calculate at sufficient detail; plan shorter legs.');
  const w=Math.ceil(widthM/cell)+1,h=Math.ceil(heightM/cell)+1;
  const canvas=makeCanvas();canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)throw Error('Could not create route grid.');
  const xy=([lon,latitude])=>[(lon-bbox[0])*sx/cell,(latitude-bbox[1])*sy/cell];
  const margin=clearanceM+cell*Math.SQRT2/2;ctx.fillStyle='#000';ctx.strokeStyle='#000';ctx.lineWidth=2*margin/cell;ctx.lineJoin='round';ctx.lineCap='round';
  for(const f of features){
   if(!f.coords?.length)continue;
   const land=f.kind==='polygon'&&[0x10100,0x10101,0x10102,0x10409,0x10503,0x10508].includes(f.type);
   const line=f.kind==='line'&&[0x10101,0x10400,0x10403,0x10404,0x10409,0x1040b,0x1040c].includes(f.type);
   const danger=f.kind==='point'&&f.type>=0x10400&&f.type<=0x1040f&&f.type!==0x1040e;
   if(!land&&!line&&!danger)continue;
   ctx.beginPath();const first=xy(f.coords[0]);
   if(danger){ctx.arc(first[0],first[1],margin/cell,0,2*Math.PI);ctx.fill();continue}
   ctx.moveTo(...first);for(const p of f.coords.slice(1))ctx.lineTo(...xy(p));
   if(land){ctx.closePath();ctx.fill()}ctx.stroke();
  }
  const rgba=ctx.getImageData(0,0,w,h).data,blocked=new Uint8Array(w*h);
  for(let i=0;i<blocked.length;i++)blocked[i]=rgba[i*4+3]?1:0;
  function grid(p){const [x,y]=xy(p),gx=Math.floor(x),gy=Math.floor(y);if(gx<0||gy<0||gx>=w||gy>=h)throw Error('Route point outside the inspected area.');return gy*w+gx}
  const startCell=grid(start),endCell=grid(end),indices=simplifyPath(blocked,w,findPath(blocked,w,h,startCell,endCell));
  if(startCell===endCell)return {coords:[start,end],distance:distanceNm(start,end),cell};
  const coords=indices.map(i=>[bbox[0]+((i%w)+.5)*cell/sx,bbox[1]+(Math.floor(i/w)+.5)*cell/sy]);
  coords.unshift(start);coords.push(end);
  return {coords,distance:coords.slice(1).reduce((sum,p,i)=>sum+distanceNm(coords[i],p),0),cell};
 }
 return {distanceNm,nearbySoundings,findPath,simplifyPath,bounds,buildRoute};
})();
if(typeof module!=='undefined')module.exports=ChartRouting;
