/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
run(async({page})=>{
 const el=id=>page.locator('#'+id),map=el('chart'),sidebar=el('sidebar');
 const width=async()=>(await map.boundingBox()).width;
 const original=await width();
 await el('close-panel').click();
 assert(await width()>original+240);
 await el('layers-tab').click();assert.equal(await width(),original);
 const sample=()=>map.evaluate(c=>Array.from(c.getContext('2d').getImageData(c.width*.53,c.height*.54,1,1).data));
 const light=await sample();await el('theme').click();
 const dark=await sample();assert(dark[2]<light[2]-70);
 await el('fullscreen').click();await el('exit-fullscreen').waitFor();
 assert(await sidebar.isHidden());assert(await width()>original+240);
 await el('exit-fullscreen').click();await el('fullscreen').waitFor();
 for(const [w,h] of [[320,700],[390,844],[768,970],[860,380],[1100,820]]){
  await page.setViewportSize({width:w,height:h});
  await page.waitForFunction(([w,h])=>window.innerWidth===w&&window.innerHeight===h,[w,h]);
  if(w<760){
   await sidebar.waitFor({state:'hidden'});
   assert.equal(await width(),w);
   await el('layers-tab').click();await sidebar.waitFor();
   const before=await sidebar.boundingBox(),grip=await el('sheet-handle').boundingBox();
   assert(before.height<h*.62);
   await page.mouse.move(grip.x+grip.width/2,grip.y+9);
   await page.mouse.down();await page.mouse.move(grip.x+grip.width/2,grip.y-85,{steps:5});await page.mouse.up();
   assert((await sidebar.boundingBox()).height>before.height+70);
   await page.keyboard.press('Escape');
   assert(await sidebar.isHidden());
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  for(const id of ['theme','fullscreen','language','zoom-in','view-3d','north']){
   const rect=await el(id).boundingBox();
   assert(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=w&&rect.y+rect.height<=h,id+' fits '+w+'px');
  }
 }
 console.log('Shell checks passed: 2D palette, full screen, sidebar, drag handle and viewport sizes');
}).catch(e=>{console.error(e);process.exitCode=1});
