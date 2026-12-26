/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const {Camera}=require('../web/view.js');
const {along}=require('../web/terrain-grid.js');
const {plan,valid,sample,mercator,latitude,LIMIT}=require('../web/terrain-grid.js');
const center=[18,mercator(59)];
const options={width:1620,height:940,scale:26000,pitch:45,center};
const tiles=plan(new Camera(options));
const keys=new Set(tiles.map(t=>t.key));
assert.equal(tiles.length,keys.size);
assert(tiles.some(t=>t.size===129));
const shifted=plan(new Camera({...options,center:[18.000001,center[1]]}));
assert.deepEqual(shifted.map(t=>t.key),tiles.map(t=>t.key));
assert.deepEqual(shifted.map(t=>t.bounds),tiles.map(t=>t.bounds));
for(const [width,height] of [[320,740],[1640,900],[2500,480],[1200,1200]]) {
 for(const pitch of [0,20,45,60])for(const yaw of [0,.12,1.56,2.1,-.9])for(const scale of [7,420,29000,800000]){
  const camera=new Camera({width,height,scale,pitch,yaw,center}),grid=plan(camera);
  assert(grid.length<=LIMIT);
  for(const t of grid){
   assert([65,129].includes(t.size));
   assert(t.bounds.every(Number.isFinite));
   assert(t.bounds[0]>=-180&&t.bounds[2]<=180&&t.bounds[1]>=-85&&t.bounds[3]<=85);
  }
  for(let i=0;i<=10;i++)for(let j=0;j<=10;j++){
   const [x,y]=camera.ground(width*i/10,height*j/10),lat=latitude(y);
   if(Math.abs(x)>180||Math.abs(lat)>85)continue;
   assert(grid.some(({bounds:[w,s,e,n]})=>w<=x+1e-10&&e>=x-1e-10&&s<=lat+1e-10&&n>=lat-1e-10),
     'visible chart plane has a tile at '+JSON.stringify({x,lat,pitch,yaw,width,height,scale}));
  }
 }
}
// A raised point can project onto the screen from beyond the front edge
// of the chart plane. The tile budget must still hold after rotation.
for(const yaw of [0,.5,1.56,2.4,-1.2]){
 const camera=new Camera({width:390,height:705,scale:950000,pitch:55,yaw,center});
 const grid=plan(camera);
 const [x,y]=camera.ground(195,705),shift=160/camera.scale;
 const p=[x-shift*camera.yawSin,y-shift*camera.yawCos,240/camera.scale];
 const [px,py]=camera.screen(p);
 assert(px>=0&&px<=390&&py>=0&&py<=705);
 assert(grid.length<=LIMIT);
 assert(grid.some(({bounds:[w,s,e,n]})=>w<=p[0]&&e>=p[0]&&s<=latitude(p[1])&&n>=latitude(p[1])));
}
const data={bounds:[0,0,1,1],width:2,height:2,elevations_m:[1,3,-1,-3]};
const {sameMask}=require('../web/terrain-grid.js');
const area=(x,type=0x10101)=>({kind:'polygon',type,projected:[[x,.3],[x+.01,.4],[x,.5]]});
const coast=[area(.3),area(.6,0x10302)];
const same=(a,b)=>sameMask(a,b,data.bounds,384);
assert(same(coast,structuredClone(coast)),'a new JSON payload can project to the same coast');
assert(same(coast,[...coast,area(1.2),area(.3,0x1050e)]),'unrelated features do not invalidate a tile');
assert(!same(coast,[...coast,area(1.02)]),'padding is needed for edge slopes');
assert(!same(coast,[...coast].reverse()),'order affects the painted coastline');
assert(!same(coast,[area(.3),area(.6,0x10301)]),'tidal colours are part of the mask');
assert(!same(coast,[area(.3000001),area(.6,0x10302)]),'even small changes to islands invalidate the mask');
const transect=Array.from({length:600},(_,i)=>({coord:[10+i*.0017,59+Math.cos(i/145)*.2]}));
const routeTiles=along(transect);
assert(routeTiles.length<=20);
assert.equal(routeTiles.flatMap(t=>t.samples).length,600);
for(const tile of routeTiles)for(const {coord:[x,y]} of tile.samples){
 const [w,s,e,n]=tile.bounds;assert(w<=x&&x<=e&&s<=y&&y<=n);
}
assert(valid(data));
assert.equal(sample(data,.5,.5),0);
assert(Math.abs(sample(data,.3,1)-1.6)<1e-12);
assert.equal(sample(data,1,0),-3);
assert.equal(sample(data,-.01,0),null);
data.elevations_m[0]=null;
assert(valid(data));assert.equal(sample(data,.5,.5),null);assert.equal(sample(data,1,.5),0);
data.elevations_m[0]=Infinity;
assert(!valid(data));
assert(!valid({...data,width:130}));
assert(!valid({...data,elevations_m:[1]}));
console.log('Terrain planning covers the view, stays bounded, reuses grids and preserves missing samples');
