/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run,defaultFeatures}=require('./fixture.cjs');
const isStrip=u=>u.pathname==='/api/features'&&u.searchParams.get('prefetch')==='1';
let release,started;
const blocked=new Promise(done=>{release=done});
const pending=new Promise(done=>{started=done});
let calls=0;
const api=async u=>{
 if(!isStrip(u))return;
 const [w,s,e,n]=u.searchParams.get('bbox').split(',').map(Number);
 if(++calls===2){started();await blocked}
 return {chart_id:'a',features:[{kind:'polygon',type:0x10101,coords:[[w,s],[e,s],[e,n],[w,n]]}],
  warnings:[],stats:{effective_bits: Number(u.searchParams.get('bits'))}};
};
run(async({page,ready,requests})=>{
 const pan=async key=>{await page.locator('#chart').press(key);await ready()};
 assert.equal(requests.filter(isStrip).length,0);
 await pan('ArrowRight');
 await page.waitForFunction(()=>!!rendered?.edge);
 const read=requests.filter(u=>u.pathname==='/api/features'&&!isStrip(u)).at(-1);
 const first=requests.find(isStrip),p=first.searchParams;
 const edge=p.get('bbox').split(',').map(Number),view=read.searchParams.get('bbox').split(',').map(Number);
 assert.equal(p.get('chart'),'a','prefetch uses resolved base only');
 assert.equal(read.searchParams.get('chart'),'auto');
 assert.equal(p.get('generation'),read.searchParams.get('generation'));
 assert.equal(p.get('client'),read.searchParams.get('client'));
 assert(Math.abs(edge[0]-view[2])<1e-8);
 assert(Math.abs((edge[2]-edge[0])/(view[2]-view[0])-.24)<1e-6);
 assert.deepEqual(await page.evaluate(()=>features.map(f=>f.type)),defaultFeatures.map(f=>f.type));
 assert(await page.evaluate(()=>rendered.edge.x>=width-1&&rendered.edge.strip.width<width/3));
 await pan('ArrowLeft');
 await Promise.race([pending,page.waitForTimeout(1700)]);
 assert.equal(calls,2);
 const second=requests.filter(isStrip).at(-1),west=second.searchParams.get('bbox').split(',').map(Number);
 assert(west[2]<edge[0],'reversal reads west of the view');
 await page.locator('#chart-select').selectOption('b');await ready();
 release();await page.waitForTimeout(230);
 assert(await page.evaluate(()=>visibleChart==='b'&&!rendered.edge));
 assert.equal(requests.filter(isStrip).length,2,'a chart switch clears the direction');
 console.log('Directional prefetch passed: bounded edge, pan reversal, Auto isolation and stale cancellation');
},{api}).catch(e=>{release();console.error(e);process.exitCode=1});
