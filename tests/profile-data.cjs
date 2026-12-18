/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const {distanceNm,nearbySoundings}=require('../web/routing.js');
const {stats,MAX_POINTS}=require('../web/voyages.js');
const {track,samples,soundings,landGaps,MAX_SAMPLES}=require('../web/profile-data.js');
const near=(actual,expected,tol=1e-8)=>assert(Math.abs(actual-expected)<tol,`${actual} ≠ ${expected}`);
const sounding=(lon,lat,depth=7,type=0x10301)=>({kind:'point',type,depth_m:depth,coords:[[lon,lat]]});

const path=[[0,0],[1,0],[1,0],[1,2]],route=track(path);
const turn=distanceNm(path[0],path[1]);
assert.equal(route.nm,stats(path,10).nm);
near(route.nm,turn*3);
assert.deepEqual(route.at(-1),path[0]);
assert.deepEqual(route.at(turn),path[1]);
assert.deepEqual(route.at(route.nm+1),path[3]);
assert.deepEqual(route.at(turn/2),[.5,0]);
near(route.at(turn*2)[1],1);
assert.equal(route.course(0),90);
assert.equal(route.course(turn),0);
assert.equal(route.course(route.nm),0);
assert.equal(route.course(NaN),null);
assert.equal(track([[0,40],[180,-40]]).course(0),null);
assert.equal(route.at(NaN),null);
const evenly=samples(route,7);
assert.equal(evenly.length,7);
evenly.forEach((s,i)=>near(s.nm,i*turn/2));
assert.deepEqual(evenly[0],{nm:0,coord:path[0]});
assert.deepEqual(evenly.at(-1),{nm:route.nm,coord:path[3]});
assert.equal(samples(route,Number.MAX_SAFE_INTEGER).length,MAX_SAMPLES);
assert.deepEqual(samples(route,0),[]);
assert.deepEqual(samples(track([]),10),[]);
assert.equal(track([]).at(0),null);
assert.throws(()=>track([[0,0],[NaN,1],[0,2]]),{code:'invalidPoint'});
for(const coords of [[[1,2]],[[1,2],[1,2]]]){
 const stationary=track(coords);
 assert.equal(stationary.nm,0);
 assert.equal(stationary.course(0),null);
 assert.deepEqual(samples(stationary,10),[{nm:0,coord:[1,2]}]);
 assert.equal(soundings(stationary,[sounding(1,2)]).length,coords.length-1);
}
path[0][0]=42;
evenly[0].coord[0]=42;
assert.deepEqual(route.at(0),[0,0]);

const simple=track([[0,0],[.01,0]]);
const a=sounding(.002,30/111320,0,0x10300),b=sounding(.008,-22/111320,8,0x10302);
const observations=soundings(simple,[
 b,a,{...a,tile:'other'},{...a,type:0x10301},{...a,depth_m:4},
 sounding(.003,51/111320),sounding(.006,0,2,0x10303),sounding(.005,0,1,0x10402),
 sounding(.004,0,-1),sounding(.004,0,NaN),sounding(.004,0,'10'),sounding('0',0),
 {...a,kind:'line'},{...a,coords:[]},null
]);
assert.deepEqual(observations.map(p=>p.depth),[0,4,8]);
near(observations[0].offset,30);
near(observations[0].nm,simple.nm*.2);
near(observations[2].offset,22);
near(observations[2].nm,simple.nm*.8);
assert.deepEqual(observations[0].coord,a.coords[0]);
assert.deepEqual(observations[2].coord,b.coords[0]);
assert.deepEqual(soundings(simple,[a],-1),[]);
assert.deepEqual(soundings(simple,[a],NaN),[]);
assert.deepEqual(soundings(simple,[a],29),[]);
assert.equal(soundings(simple,[sounding(0,50/111320)],50).length,1);
assert.equal(soundings(simple,[sounding(.01,0)],0).length,1);
assert.equal(soundings(simple,[sounding(-.0001,0)])[0].nm,0);
assert.equal(soundings(simple,[sounding(.0101,0)])[0].nm,simple.nm);

// Project to the nearer inbound leg rather than the first leg in range.
const parallel=track([[0,0],[.01,0],[.01,.0005],[0,.0005]]);
const [inbound]=soundings(parallel,[sounding(.005,.0004)]);
assert(inbound.nm>parallel.nm/2);
near(inbound.offset,11.132);
near(parallel.at(inbound.nm)[1],.0005);
const crossing=track([[-.01,0],[.01,0],[0,.01],[0,-.01]]);
const [intersection]=soundings(crossing,[sounding(0,0)]);
near(intersection.nm,distanceNm([-.01,0],[0,0]));
for(const sign of [-1,1]){
 const seam=track([[sign*179,0],[-sign*179,0]]);
 near(Math.abs(seam.at(seam.nm/2)[0]),180);
 const hits=soundings(seam,[sounding(0,0),sounding(179.5,0),sounding(-179.5,0)]);
 assert.equal(hits.length,2);
 near(hits[0].nm,seam.nm*.25);
 near(hits[1].nm,seam.nm*.75);
 assert.equal(seam.course(0),sign===1?90:270);
}

// Cross-check the spatial index against exhaustive chart sounding checks
// at varied latitudes and along a curved route with overlapping branches.
for(const latitude of [0,59,84]){
 const coords=Array.from({length:121},(_,i)=>[18+.05*Math.sin(i/9),latitude+.02*Math.sin(i/7)]);
 const curve=track(coords);
 for(let i=0;i<120;i++){
  const [lon,lat]=curve.at(curve.nm*i/120);
  const f=sounding(lon+.001*Math.cos(i),lat+.001*Math.sin(i));
  const expected=nearbySoundings([f],coords,50),hits=soundings(curve,[f],50);
  assert.equal(hits.length,expected.count);
  if(!hits.length)continue;
  const [hit]=hits;
  near(hit.offset,expected.distance);
  const [x,y]=curve.at(hit.nm),[px,py]=hit.coord;
  near(Math.hypot((px-x)*111320*Math.cos(py*Math.PI/180),(py-y)*111320),hit.offset,1e-6);
 }
}

// A maximum-size GPX and a large feature batch. Out-of-range points inside
// the overall chart bounds still require pruning the individual route legs.
const long=Array.from({length:MAX_POINTS},(_,i)=>[16+i*.001,57+i*.001]);
const voyage=track(long);
const features=long.map(([lon,lat],i)=>sounding(lon,lat,i)).reverse();
for(let i=0;i<50000;i++)features.push(sounding(16+(i%900)/1000,58.1+(i%800)/1000));
const projected=soundings(voyage,features);
assert.equal(projected.length,MAX_POINTS);
projected.forEach((p,i)=>{
 assert.equal(p.depth,i);
 near(p.offset,0);
 assert.deepEqual(p.coord,long[i]);
 assert.deepEqual(voyage.at(p.nm),long[i]);
});
assert.equal(projected.at(-1).nm,voyage.nm);
const island=(west,east,type=0x10101)=>({kind:'polygon',type,coords:[[west,-1],[east,-1],[east,1],[west,1]]});
const gaps=landGaps(Array.from({length:20},(_,i)=>({coord:[i,0]})),[
 island(1.9,2.1),island(3.2,3.8),island(6,11,0x10302),island(18.9,19.5),island(20,21)
]);
assert.deepEqual([...gaps.land],[2,19]);
assert.deepEqual([...gaps.breaks],[2,3,4,19]);
console.log('Route profile samples, charted land and indexed soundings passed for',long.length,'points and',features.length,'features');
