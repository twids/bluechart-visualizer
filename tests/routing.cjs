// Synthetic routing checks; no chart data.
const assert=require('node:assert/strict');
const {distanceNm,nearbySoundings,findPath,simplifyPath,bounds}=require('../web/routing.js');
assert(Math.abs(distanceNm([0,0],[0,1])-60.04)<.1);
assert.equal(distanceNm([18,59],[18,59]),0);
const longBounds=bounds([18,59],[19.5,59.5]);
assert(longBounds[0]<18&&longBounds[2]>19.5&&longBounds[1]<59&&longBounds[3]>59.5,'long routes retain a search margin');
assert.throws(()=>bounds([NaN,59],[18,59]),/Invalid route/);
const sounding=(type,depth,lon,lat)=>({kind:'point',type,depth_m:depth,coords:[[lon,lat]]});
const samples=[sounding(0x10301,7,18.005,59.0001),sounding(0x10302,3,18.01,59.0051),sounding(0x10301,1,18.005,59.01),sounding(0x10303,0,18.005,59),sounding(0x10402,0.5,18.005,59)];
const summary=nearbySoundings(samples,[[18,59],[18.01,59],[18.01,59.01]],50);
assert.equal(summary.count,2);assert.equal(summary.depth,3);assert(summary.distance<20);
assert.deepEqual(nearbySoundings(samples,[[20,59],[20.01,59]],50),{count:0});
assert.equal(nearbySoundings([sounding(0x10301,0,18.005,59)],[[18,59],[18.01,59]],50).depth,0);
const w=12,h=10,blocked=new Uint8Array(w*h);
// A wall with a single passage forces a detour.
for(let y=0;y<h;y++)if(y!==7)blocked[y*w+6]=1;
const route=findPath(blocked,w,h,2*w+2,2*w+10);
assert(route.some(i=>i===7*w+6));
const simplified=simplifyPath(blocked,w,route);
assert(simplified.length<route.length&&simplified.length>2,'simplification must keep a detour around the wall');
for(const i of route)assert.equal(blocked[i],0);
assert.throws(()=>findPath(blocked,w,h,6,10),/too close/);
blocked[7*w+6]=1;
assert.throws(()=>findPath(blocked,w,h,2*w+2,2*w+10),/No route/);
const corner=new Uint8Array([0,1,1,0]);
assert.throws(()=>findPath(corner,2,2,0,3),/No route/,'diagonal movement may not cut through land');
console.log('Routing distance and obstacle checks passed');
