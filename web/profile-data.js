/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartProfileData=(()=>{
 const voyages=typeof module==='object'&&module.exports?require('./voyages.js'):ChartVoyages;
 const MAX_SAMPLES=4096;
 const clamp=t=>Math.max(0,Math.min(1,t));

 // A balanced tree of segment bounds avoids a route-wide scan for every
 // sounding. A long diagonal leg needs just one entry, irrespective of scale.
 function index(legs){
  const box={west:Infinity,east:-Infinity,south:Infinity,north:-Infinity};
  for(const leg of legs){
   box.west=Math.min(box.west,leg.ax,leg.bx);
   box.east=Math.max(box.east,leg.ax,leg.bx);
   box.south=Math.min(box.south,leg.ay,leg.by);
   box.north=Math.max(box.north,leg.ay,leg.by);
  }
  if(legs.length<=8){box.legs=legs;return box}
  const horizontal=box.east-box.west>box.north-box.south;
  const center=leg=>horizontal?leg.ax+leg.bx:leg.ay+leg.by;
  legs.sort((a,b)=>center(a)-center(b));
  const mid=legs.length>>1;
  box.left=index(legs.slice(0,mid));
  box.right=index(legs.slice(mid));
  return box;
 }
 function nearest(root,lon,lat,radius){
  // Match ChartRouting.nearbySoundings' local metric at the observation.
  const sx=111320*Math.cos(lat*Math.PI/180),sy=111320;
  let offset=radius,nm=Infinity;
  function visit(box,x){
   if((box.south-lat)*sy>offset||(lat-box.north)*sy>offset||
      (box.west-x)*sx>offset||(x-box.east)*sx>offset)return;
   if(!box.legs){visit(box.left,x);visit(box.right,x);return}
   for(const leg of box.legs){
    const ax=(leg.ax-x)*sx,ay=(leg.ay-lat)*sy;
    const dx=(leg.bx-x)*sx-ax,dy=(leg.by-lat)*sy-ay;
    const t=dx||dy?clamp(-(ax*dx+ay*dy)/(dx*dx+dy*dy)):0;
    const distance=Math.hypot(ax+t*dx,ay+t*dy);
    const along=leg.start+t*leg.nm;
    if(distance<offset||(distance===offset&&along<nm)){offset=distance;nm=along}
   }
  }
  visit(root,lon);
  // Legs crossing the antimeridian are indexed on the short, unwrapped side.
  if((lon+180)*sx<=radius||root.east>180)visit(root,lon+360);
  if((180-lon)*sx<=radius||root.west<-180)visit(root,lon-360);
  return nm===Infinity?null:{nm,offset};
 }

 function track(coords){
  // Share the route panel's ChartRouting.distanceNm totals and true courses.
  const route=voyages.stats(coords),legs=[];
  const first=coords[0]?.slice(),last=coords.at(-1)?.slice();
  let start=0,tree;
  for(const {from,to,nm,course} of route.legs){
   if(!nm)continue;
   const [ax,ay]=coords[from-1],[lon,by]=coords[to-1];
   const bx=lon-ax>180?lon-360:lon-ax< -180?lon+360:lon;
   legs.push({ax,ay,bx,by,start,nm,course});
   start+=nm;
  }
  if(!legs.length&&coords.length>1){
   const [ax,ay]=first;
   legs.push({ax,ay,bx:ax,by:ay,start:0,nm:0,course:null});
  }
  function legAt(nm){
   let lo=0,hi=legs.length-1;
   while(lo<hi){
    const mid=(lo+hi)>>1,leg=legs[mid];
    if(nm>=leg.start+leg.nm)lo=mid+1;else hi=mid;
   }
   return legs[lo];
  }
  function at(nm){
   if(!first||!Number.isFinite(nm))return null;
   if(nm<=0)return first.slice();
   if(nm>=route.nm)return last.slice();
   const leg=legAt(nm),t=clamp((nm-leg.start)/leg.nm);
   const lon=leg.ax+t*(leg.bx-leg.ax),lat=leg.ay+t*(leg.by-leg.ay);
   return [lon>180?lon-360:lon< -180?lon+360:lon,lat];
  }
  function course(nm){
   return Number.isFinite(nm)?legAt(nm)?.course??null:null;
  }
  function project(lon,lat,radius){
   if(!legs.length)return null;
   tree??=index(legs.slice());
   return nearest(tree,lon,lat,radius);
  }
  return {nm:route.nm,at,course,project};
 }
 function samples(track,count){
  if(!Number.isInteger(count)||count<=0||!track.at(0))return [];
  const n=track.nm?Math.min(MAX_SAMPLES,Math.max(2,count)):1;
  return Array.from({length:n},(_,i)=>{
   const nm=i===n-1?track.nm:track.nm*(i/(n-1));
   return {nm,coord:track.at(nm)};
  });
 }
 function soundings(track,features,radius=50){
  if(!Array.isArray(features)||!Number.isFinite(radius)||radius<0)return [];
  const seen=new Set(),result=[];
  for(const f of features){
   if(f?.kind!=='point'||![0x10300,0x10301,0x10302].includes(f.type)||
      !Number.isFinite(f.depth_m)||f.depth_m<0||!Array.isArray(f.coords?.[0]))continue;
   const [lon,lat]=f.coords[0];
   if(!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)continue;
   const hit=track.project(lon,lat,radius);
   if(!hit)continue;
   // The same observation may occur on adjacent tiles. Different depths
   // at the same coordinate remain distinct observations.
   const key=`${lon},${lat},${f.depth_m}`;
   if(seen.has(key))continue;
   seen.add(key);
   result.push({...hit,depth:f.depth_m,coord:[lon,lat]});
  }
  return result.sort((a,b)=>a.nm-b.nm||a.offset-b.offset||a.depth-b.depth);
 }
 // Mask negative model samples on charted land. Also split the line where
 // a narrow island fits *between* adjacent samples. Test only the sections
 // whose bounding boxes overlap the polygon, using the same index as above.
 function landGaps(points,features){
  const land=new Set(),breaks=new Set(),segments=[];
  for(let i=1;i<points.length;i++){
   const [ax,ay]=points[i-1].coord,[bx,by]=points[i].coord;
   if(Math.abs(bx-ax)>180){breaks.add(i);continue}
   segments.push({ax,ay,bx,by,i});
  }
  const tree=index(segments);
  for(const f of features){
   if(f.kind!=='polygon'||f.type<0x10100||f.type>0x10102||f.coords.length<3)continue;
   let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
   for(const [x,y] of f.coords){w=Math.min(x,w);e=Math.max(x,e);s=Math.min(y,s);n=Math.max(y,n)}
   function visit(box){
    if(box.east<w||box.west>e||box.north<s||box.south>n)return;
    if(!box.legs){visit(box.left);visit(box.right);return}
    for(const {ax,ay,bx,by,i} of box.legs){
     if(Math.max(ax,bx)<w||Math.min(ax,bx)>e||Math.max(ay,by)<s||Math.min(ay,by)>n)continue;
     let a=false,b=false;
     let [x,y]=f.coords.at(-1);
     for(const [u,v] of f.coords){
      if((y>ay)!==(v>ay)&&ax<x+(u-x)*(ay-y)/(v-y))a=!a;
      if((y>by)!==(v>by)&&bx<x+(u-x)*(by-y)/(v-y))b=!b;
      const det=(bx-ax)*(v-y)-(by-ay)*(u-x);
      if(det){
       const t=((x-ax)*(v-y)-(y-ay)*(u-x))/det;
       const r=((x-ax)*(by-ay)-(y-ay)*(bx-ax))/det;
       if(t>=0&&t<=1&&r>=0&&r<=1)breaks.add(i);
      }
      x=u;y=v;
     }
     if(a)land.add(i-1);
     if(b)land.add(i);
    }
   }
   visit(tree);
  }
  return {land,breaks};
 }
 return {track,samples,soundings,landGaps,MAX_SAMPLES};
})();
if(typeof module==='object'&&module.exports)module.exports=ChartProfileData;
