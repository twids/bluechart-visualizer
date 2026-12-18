/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');
const {readFix,screenCourse,turn,MAX_AGE}=require('../web/boat.js');
const {Camera}=require('../web/view.js');
const now=1710000000000;
const input=(coords={},dt=0)=>({timestamp:now+dt,coords:{longitude:18,latitude:59,accuracy:4,heading:null,speed:null,...coords}});
const fix=(coords={},dt=0,history=[])=>readFix(input(coords,dt),history,now);
const near=(a,b,tolerance=.001)=>assert(Math.abs(a-b)<tolerance,a+' vs '+b);
const first=fix({},-5000);
assert.deepEqual(first.point,[18,59]);
assert.equal(first.course,null);
assert.equal(first.knots,null);
const north=fix({speed:1852/3600,heading:0});
assert.equal(north.course,0,'true north is a valid course');
assert.equal(fix({heading:248}).course,248,'a phone may send course without speed');
near(north.knots,1);
for(const speed of [0,.15,.49]){
 const anchored=fix({speed,heading:90,latitude:59.0001},0,[first]);
 assert.equal(anchored.course,null,'no course while stationary');
 assert.equal(anchored.estimatedSpeed,false);
}
for(const heading of [360,-1,null,NaN,Infinity])assert.equal(fix({speed:2,heading}).course,null);
for(const coords of [{longitude:181},{latitude:85},{latitude:NaN},{longitude:Infinity},{accuracy:-1},{accuracy:null}]){
 assert.equal(fix(coords),null);
}
assert.equal(fix({},-MAX_AGE),null);
assert.equal(fix({},5000),null);
assert.equal(fix({},-6000,[first]),null,'ignore out-of-order readings');
assert.equal(fix({},-5000,[first]),null,'ignore duplicates');
assert.equal(fix({accuracy:150,speed:5,heading:180}).course,null);
const jitter=fix({latitude:59.000055},0,[first]);
assert.equal(jitter.course,null);
assert.equal(jitter.knots,null);
const east=fix({longitude:18.00025},0,[first]);
near(east.course,90,.01);
near(east.knots,5.57,.03);
assert(east.estimatedCourse&&east.estimatedSpeed);
const stopped=fix({longitude:18.00025},0,[first,fix({longitude:18.00025},-1500)]);
assert.equal(stopped.course,null);
assert.equal(stopped.knots,null);
assert.equal(fix({longitude:18.1},0,[first]).course,null,'no inferred course on teleport');
const measured=fix({speed:4,heading:281,longitude:18.00025},0,[first]);
near(measured.knots,7.7754);
assert.equal(measured.course,281);
assert(!measured.estimatedCourse&&!measured.estimatedSpeed);
const partial=fix({speed:3,latitude:59.0001},0,[first]);
assert.equal(partial.course,0);
assert(partial.estimatedCourse&&!partial.estimatedSpeed);
const rad=Math.PI/180;
near(turn(359*rad,1*rad),2*rad);
near(turn(1*rad,359*rad),-2*rad);
const camera=(pitch,yaw)=>new Camera({width:390,height:700,center:[18,73],scale:20000,pitch,yaw:yaw*rad});
near(screenCourse(camera(0,0),[18,73],90),90);
near(screenCourse(camera(0,82),[18,73],90),8);
near(screenCourse(camera(60,82),[18,73],82),0);
near(screenCourse(camera(60,0),[18,73],45),63.43495);
console.log('Boat fixes, knots, estimated course, noise, timestamps and 3D projection passed');
