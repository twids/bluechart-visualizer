/* SPDX-License-Identifier: GPL-3.0-only */
// Synthetic land, soundings and a building point over water. No chart files.
'use strict';
const assert=require('node:assert/strict');
const {run,defaultFeatures}=require('./fixture.cjs');
const house=x=>({kind:'point',type:0x10304,coords:[[x,59.05]],tile:'MTEST'});
const features=[...defaultFeatures,house(18.023),house(18.027)];
let building=false;
function api(url){
 if(url.pathname==='/api/build-status')return {search:building,overview:false};
 if(url.pathname!=='/api/terrain')return;
 const size=+url.searchParams.get('size'),bounds=url.searchParams.get('bbox').split(',').map(Number);
 const elevations_m=Array.from({length:size*size},(_,i)=>
   bounds[0]+(bounds[2]-bounds[0])*(i%size)/(size-1)<18.025?14:-22);
 return {chart_id:'a',width:size,height:size,bounds,elevations_m,available:size*size};
}
run(async({page,ready,requests})=>{
 const glErrors=[];
 page.on('console',message=>{
   if(/Shader Error|WebGL: INVALID|Terrain renderer fell back/i.test(message.text()))glErrors.push(message.text());
 });
 const el=id=>page.locator('#'+id),choice=el('show-archipelago');
 const terrain=()=>page.waitForFunction(()=>terrainLayer.visible&&
   document.getElementById('terrain-status').getAttribute('aria-busy')==='false');
 const tileReads=()=>requests.filter(u=>['/api/features','/api/terrain'].includes(u.pathname)).length;
 const statusReads=()=>requests.filter(u=>u.pathname==='/api/build-status').length;
 const probe=()=>page.evaluate(()=>{
   const houses=features.filter(f=>f.type===0x10304).map(f=>!!terrainLayer.symbol(f));
   const ctx=canvas.getContext('2d'),d=canvas.width/width;
   const pixels=ctx.getImageData((width*.5+22)*d,(height*.5+45)*d,100,100).data;
   let hash=0;
   for(const v of pixels)hash=Math.imul(hash^v,16777619);
   return {houses,hash,sample:terrainLayer.sampleAt([18.0258,59.05])};
 });
 assert(await choice.isChecked());
 assert(await choice.isHidden());
 assert(await page.evaluate(()=>!performance.getEntriesByType('resource').some(r=>/\/(relief|archipelago)\.js$/.test(r.name))),
   '2D must not load the WebGL modules');
 await page.evaluate(()=>{
   window.renders=[];
   const c=canvas.getContext('2d'),drawImage=c.drawImage;
   c.drawImage=function(image,...args){
     if(image instanceof HTMLCanvasElement)renders.push([image.width,image.height]);
     return drawImage.call(this,image,...args);
   };
 });
 await el('view-3d').tap();await ready();await terrain();
 const lit=await probe();
 assert.deepEqual(lit.houses,[true,false],'only a charted house on land may be raised');
 assert.equal(lit.sample.value,-22);
 const counts=[tileReads(),statusReads(),await page.evaluate(()=>renders.length)];
 await page.waitForTimeout(2250);
 assert.deepEqual([tileReads(),statusReads(),await page.evaluate(()=>renders.length)],counts,
   'a stationary chart needs no animation, tile reload or completed-index polling');
 const frames=await page.evaluate(()=>{
   const full=renders.at(-1),dpr=canvas.width/width;
   draw(false);const moving=renders.at(-1);draw();
   return {full,moving,dpr,width,height};
 });
 assert.equal(frames.dpr,3,'text and symbols retain display resolution');
 assert.deepEqual(frames.full,[Math.round(frames.width*1.5),Math.round(frames.height*1.5)]);
 assert.deepEqual(frames.moving,[frames.width,frames.height]);
 assert.deepEqual(await probe(),lit,'the same view is stable after a gesture');
 await el('view-options').tap();
 assert(await choice.isVisible());
 assert.equal(await choice.getAttribute('aria-labelledby'),'archipelago-label');
 await choice.uncheck();
 const plain=await probe();
 assert.deepEqual(plain.houses,[false,false]);
 assert.notEqual(plain.hash,lit.hash,'switching off returns to flat water colouring');
 assert.deepEqual(plain.sample,lit.sample,'the environment must never edit model values');
 await choice.check();
 assert.deepEqual(await probe(),lit);
 await el('mode-seabed').tap();
 assert(await choice.isHidden());
 assert.deepEqual((await probe()).houses,[false,false]);
 await el('mode-surface').tap();
 assert.deepEqual(await probe(),lit);
 assert.equal(tileReads(),counts[0],'surface switches reuse all chart and DEM data');
 await el('language').tap();
 if(await choice.isHidden())await el('view-options').tap();
 assert(await page.getByRole('checkbox',{name:'Skärgårdsmiljö',exact:true}).isVisible());
 assert(await page.getByText('Vrid med två fingrar.',{exact:false}).isVisible());
 await choice.uncheck();
 await page.reload();await ready();await terrain();
 assert(!await choice.isChecked(),'the preference survives a reload');
 assert.deepEqual((await probe()).houses,[false,false]);
 await el('view-options').tap();await choice.check();
 await el('view-options').tap();
 await page.evaluate(()=>{
   layers.land=false;draw();
 });
 assert.deepEqual((await probe()).houses,[false,false]);
 await page.evaluate(()=>{layers.land=true;layers.symbols=false;draw()});
 assert.deepEqual((await probe()).houses,[false,false]);

 const visibility=hidden=>page.evaluate(h=>{
   if(h)Object.defineProperty(document,'hidden',{value:true,configurable:true});
   else delete document.hidden;
   document.dispatchEvent(new Event('visibilitychange'));
 },hidden);
 building=true;await visibility(true);await visibility(false);
 // The compact mobile header hides the status area through CSS.
 await page.waitForFunction(()=>!document.getElementById('build-status').hidden);
 const reads=statusReads();
 await visibility(true);await page.waitForTimeout(2200);
 assert.equal(statusReads(),reads,'index polling stops in the background');
 building=false;await visibility(false);
 await page.waitForFunction(()=>document.getElementById('build-status').hidden);
 assert.equal(statusReads(),reads+1);
 await page.evaluate(()=>{layers.symbols=true;zoom(6)});
 await ready();await terrain();
 const near=await probe();
 assert.equal(near.sample.value,-22);
 await el('theme').tap();
 assert.notEqual((await probe()).hash,near.hash,'close-up water responds to night mode');
 await el('theme').tap();
 assert.deepEqual(await probe(),near);
 assert.deepEqual(glErrors,[]);
 console.log('Archipelago controls, persistence, mobile rendering, idle behaviour and index updates passed');
},{api,features,hasTouch:true,deviceScaleFactor:3,viewport:{width:390,height:844},
 query:'?lon=18.025&lat=59.05&scale=32000&chart=a&view=2d'}
).catch(error=>{console.error(error);process.exitCode=1});
