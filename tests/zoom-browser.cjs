/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
let hold;
run(async({page,ready,requests})=>{
 const reads=()=>requests.filter(u=>u.pathname==='/api/features'&&!u.searchParams.has('prefetch'));
 await page.evaluate(()=>{
  window.delays=[];
  const old=window.schedule;
  window.schedule=(ms=0)=>{delays.push(ms);return old(ms)};
 });
 const initial=await page.evaluate(()=>scale);
 const before=reads().length;
 assert.equal(before,1,'initial canvas sizing and first fit must share a map read');
 await page.locator('#zoom-in').click();await ready();
 assert.equal(await page.evaluate(()=>scale),initial*1.5);
 assert.equal(await page.evaluate(()=>delays.at(-1)),0);
 assert.equal(reads().length,before+1);
 await page.locator('#chart').press('-');await ready();
 assert(Math.abs(await page.evaluate(()=>scale)-initial)<1e-8);
 assert.equal(await page.evaluate(()=>delays.at(-1)),0);
 const start=reads().length;
 await page.evaluate(()=>{
  const r=canvas.getBoundingClientRect();
  const x=Math.round(r.left+width*.34),y=Math.round(r.top+height*.48);
  window.pointer=[x-r.left,y-r.top];
  window.anchor=coord(x-r.left,y-r.top);
  for(let i=0;i<15;i++)canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-5,clientX:x,clientY:y,cancelable:true}));
 });
 await ready();
 const view=await page.evaluate(()=>({
  anchorError:Math.hypot(...screen(anchor).map((v,i)=>v-pointer[i])),
  scale,delays:delays.slice(-15)
 }));
 assert(view.anchorError<.01);
 assert(view.delays.every(ms=>ms>0&&ms<=100));
 assert.equal(reads().length,start+1,'a burst of wheel events should read just the last viewport');
 assert.equal(+new URL(page.url()).searchParams.get('scale'),view.scale);
 let release;
 hold=new Promise(resolve=>{release=resolve});
 const indicator=page.locator('#map-loading');
 const busy=await page.evaluate(()=>{
  document.getElementById('zoom-in').click();
  return [canvas.getAttribute('aria-busy'),getComputedStyle(document.getElementById('map-loading')).visibility];
 });
 assert.deepEqual(busy,['true','hidden'],'signal busy promptly without a flash');
 await indicator.waitFor({state:'visible'});
 // Moving a route point or right-dragging in 2D doesn't invalidate the read.
 const rect=await page.locator('#chart').boundingBox();
 await page.mouse.move(rect.x+240,rect.y+180);
 await page.mouse.down({button:'right'});
 await page.mouse.move(rect.x+300,rect.y+215);
 assert.equal(await page.evaluate(()=>drag?.moved),true);
 release();hold=null;await ready();
 await page.mouse.up({button:'right'});
 assert.equal(await indicator.isVisible(),false);
 assert.equal(await indicator.getAttribute('data-visible'),null);
 await page.mouse.down();
 await page.mouse.move(rect.x+240,rect.y+180);
 await page.waitForTimeout(210);
 assert.equal(await page.locator('#chart').getAttribute('aria-busy'),'true');
 assert.equal(await indicator.isVisible(),false,'a sustained drag alone must not show a spinner');
 await page.mouse.up();await ready();
 console.log('Zoom passed: prompt commands, coalesced wheel input and stable pointer anchor');
},{api:async url=>{if(hold&&url.pathname==='/api/features')await hold}}).catch(e=>{console.error(e);process.exitCode=1});
