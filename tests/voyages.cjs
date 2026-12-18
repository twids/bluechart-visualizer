/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const {stats,toGPX,fromGPX,library,MAX_NAME,MAX_BYTES,MAX_POINTS,STORAGE_KEY}=require('../web/voyages.js');
const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-8,`${actual} ≠ ${expected}`);
const coords=[[0,0],[1,0],[1,1],[1,0],[0,0]];
const route={name:'Ön & hamnen',coords,chart:'north',knots:10};
const result=stats(coords,10);
assert.deepEqual(result.legs.map(l=>[l.from,l.to,l.course]),[[1,2,90],[2,3,0],[3,4,180],[4,5,270]]);
near(result.nm,4*60.0405400829);
near(result.minutes,result.nm*6);
near(result.legs.reduce((n,leg)=>n+leg.minutes,0),result.minutes);
near(stats([[18,60],[19,60]],5).legs[0].course,89.5669845501);
const seam=stats([[179,0],[-179,0]],8);
near(seam.nm,2*60.0405400829);
near(seam.legs[0].course,90);
assert.equal(stats([[-180,0],[180,1e-12]],5).legs[0].course,0);
assert.equal(stats([[180,1e-12],[-180,0]],5).legs[0].course,180);
assert.deepEqual(stats([],8),{legs:[],nm:0,minutes:0});
assert.deepEqual(stats([[1,1]],8),{legs:[],nm:0,minutes:0});
for(const speed of [0,-5,Infinity,NaN,null,undefined,'12',Number.MIN_VALUE]){
 const {legs,minutes}=stats(coords,speed);
 assert.equal(minutes,null);
 assert(legs.every(l=>l.minutes===null));
}
for(const pair of [[[1,2],[1,2]],[[180,0],[-180,0]]]){
 assert.deepEqual(stats(pair,5).legs[0],{from:1,to:2,nm:0,minutes:0,course:null});
}
assert.equal(stats([[0,40],[180,-40]],5).legs[0].course,null);

const xml=toGPX({name:'<a> & Å',coords:[[-180,-85],[180,85],[1.2345e-8,-2e-7]]});
assert.match(xml,/<name>&lt;a&gt; &amp; Å<\/name>/);
assert.match(xml,/<rtept lat="-0.0000002" lon="0.000000012345"\/>/);
assert.throws(()=>toGPX({coords:[[1,2]]}),{code:'noRoutes'});
assert.throws(()=>fromGPX('å'.repeat(MAX_BYTES/2+1)),{code:'fileTooLarge'});
for(const declaration of ['<!DOCTYPE gpx>', '<!ENTITY x "x">', '<?xml-stylesheet href="remote"?>']){
 assert.throws(()=>fromGPX(declaration+'<gpx/>'),{code:'invalidGPX'});
}

const store=new Map();
const storage={
 getItem:key=>store.get(key)??null,
 setItem:(key,value)=>store.set(key,value)
};
const saved=library(storage),otherTab=library(storage);
assert.deepEqual(saved.list(),[]);
const first=saved.save({...route,name:'  '+route.name+'  '});
assert.deepEqual(first,{...route,id:first.id});
const second=otherTab.save({...first,knots:5});
assert.notEqual(first.id,second.id);
assert.deepEqual(saved.list(),[second,first]);
saved.list()[0].coords[0][0]=42;
assert.deepEqual(otherTab.list(),[second,first]);
assert.equal(saved.remove(first.id),true);
assert.equal(saved.remove(first.id),false);
assert.deepEqual(otherTab.list(),[second]);
const snapshot=store.get(STORAGE_KEY);
assert(snapshot);
for(const name of [null,'','  ','x'.repeat(MAX_NAME+1),'a\x01','\ud800']){
 assert.throws(()=>saved.save({...route,name}),{code:'invalidName'});
}
for(const knots of [null,'2',-1,0,.01,201,Infinity,NaN]){
 assert.throws(()=>saved.save({...route,knots}),{code:'invalidSpeed'});
}
for(const bad of [null,undefined,{},[],[1],[1,2,3],['18',59],[' ',0],[null,0],[0,true],
 [18,NaN],[Infinity,60],[180.00001,0],[-181,0],[0,85.00001],[0,-85.01]]){
 const malformed=[[0,0],bad,[1,1]];
 assert.throws(()=>stats(malformed,6),{code:'invalidPoint'});
 assert.throws(()=>toGPX({...route,coords:malformed}),{code:'invalidPoint'});
 assert.throws(()=>saved.save({...route,coords:malformed}),{code:'invalidPoint'});
}
const full=Array.from({length:MAX_POINTS},(_,i)=>[18+i/100000,59]);
assert.equal(stats(full,10).legs.length,MAX_POINTS-1);
const oversized={...route,coords:[...full,[0,0]]};
assert.throws(()=>toGPX(oversized),{code:'tooManyPoints'});
assert.throws(()=>saved.save(oversized),{code:'tooManyPoints'});
const outOfSpace=library({...storage,setItem(){throw new DOMException('Full','QuotaExceededError')}});
assert.throws(()=>outOfSpace.save(route),{code:'storageFull'});
assert.throws(()=>outOfSpace.remove(second.id),{code:'storageFull'});
const blocked=library({getItem(){throw new Error('Access denied')}});
assert.throws(()=>blocked.list(),{code:'storageUnavailable'});
assert.throws(()=>blocked.save(route),{code:'storageUnavailable'});
assert.equal(store.get(STORAGE_KEY),snapshot);
const large=saved.save({...route,coords:full});
assert.deepEqual(otherTab.list(),[large,second]);
for(const damaged of ['{','null','{}','[null]',JSON.stringify([first,first]),JSON.stringify([{...first,chart:undefined}]),
 JSON.stringify([{...first,id:'not-an-id'}]),JSON.stringify([{...first,coords:[[1,2],[null,1]]}])]){
 store.set(STORAGE_KEY,damaged);
 assert.throws(()=>saved.list(),{code:'storageCorrupt'});
 assert.throws(()=>saved.save(route),{code:'storageCorrupt'});
 assert.throws(()=>saved.remove(first.id),{code:'storageCorrupt'});
 assert.equal(store.get(STORAGE_KEY),damaged);
}
console.log('Route statistics, GPX export and local route library passed');
