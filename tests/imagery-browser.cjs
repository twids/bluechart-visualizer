/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
const base={tile:'PTEST',image:3,bits:21,bbox:[18.03,59.02,18.085,59.08],
 clip:[[18.03,59.02],[18.062,59.02],[18.062,59.08],[18.03,59.08]]};
const inset={tile:'PTEST',bits:24,bbox:[18.033,59.026,18.061,59.073],
 clip:[[18.033,59.055],[18.055,59.055],[18.055,59.073],[18.033,59.073]]};
let rasters=[base],jpeg,detail;
const gates=new Map(),failures=new Set();
function hold(image){
 let release;
 gates.set(image,new Promise(resolve=>{release=resolve}));
 return ()=>{gates.delete(image);release()};
}
const api=async(url,route)=>{
 const p=url.searchParams;
 if(url.pathname==='/api/rasters'){
  assert.equal(p.get('chart'),'a');
  return {chart_id:'a',total:rasters.length,in_view:rasters.length,rasters};
 }
 if(url.pathname==='/api/raster'){
  assert.equal(p.get('chart'),'a');assert.equal(p.get('tile'),'PTEST');
  const image=Number(p.get('image')),entry=rasters.find(v=>v.image===image);
  assert(entry,'only indexed synthetic images may be requested');
  if(gates.has(image))await gates.get(image);
  if(failures.has(image))await route.fulfill({status:404});
  else await route.fulfill({contentType:'image/jpeg',body:entry.bits===24?detail:jpeg});
  return true;
 }
 if(url.pathname==='/api/terrain'){
  const n=Number(p.get('size'));
  return {chart_id:'a',width:n,height:n,bounds:p.get('bbox').split(',').map(Number),available:n*n,
    elevations_m:Array(n*n).fill(-6),source_spacing_m:[20,20]};
 }
};
run(async({page,requests,ready})=>{
 const el=id=>page.locator('#'+id);
 const terrainReady=()=>page.waitForFunction(()=>terrainLayer.visible&&document.getElementById('terrain-status').getAttribute('aria-busy')==='false');
 const loaded=()=>page.waitForFunction(()=>{
  const status=document.getElementById('imagery-status');
  return status.getAttribute('aria-busy')==='false'&&status.textContent.includes('Chart imagery');
 });
 jpeg=Buffer.from(await page.evaluate(()=>{
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');canvas.width=canvas.height=64;
  ctx.fillStyle='#ff0000';ctx.fillRect(0,0,64,32);ctx.fillStyle='#00ff00';ctx.fillRect(0,32,64,32);
  return canvas.toDataURL('image/jpeg',1).split(',')[1];
 }),'base64');
 detail=Buffer.from(await page.evaluate(()=>{
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');canvas.width=canvas.height=64;
  ctx.fillStyle='#ffff00';ctx.fillRect(0,0,64,64);
  return canvas.toDataURL('image/jpeg',1).split(',')[1];
 }),'base64');
 const pixel=(x,y)=>page.evaluate(([x,y])=>{
  const [u,v]=screen([x,y]);return Array.from(ctx.getImageData(u,v,1,1).data).slice(0,3);
 },[x,y]);
 const check=async()=>{
  const north=await pixel(18.046,59.067),south=await pixel(18.046,59.033),outside=await pixel(18.077,59.067);
  assert(north[0]>215&&north[1]<40,'red at north edge '+north);
  assert(south[1]>215&&south[0]<40,'green at south edge '+south);
  assert(outside[2]>100,'vector water outside clipped footprint '+outside);
 };
 assert.equal(requests.filter(u=>u.pathname.includes('raster')).length,0);
 await el('imagery-on').check();await el('imagery-alpha').fill('100');
 await loaded();
 await check();
 await el('view-3d').click();await ready();
 await terrainReady();await loaded();
 await check();
 assert(await el('show-archipelago').isDisabled(),'aerial imagery takes priority over scenery');
 assert.match(await el('archipelago-note').textContent(),/Paused while aerial/);
 assert.equal(requests.filter(u=>u.pathname==='/api/raster').length,1,'same JPEG cached across perspectives');
 const beforeZoom=requests.filter(u=>u.pathname==='/api/rasters').length;
 await page.evaluate(()=>zoom(2));await ready();await terrainReady();await loaded();
 assert.equal(requests.filter(u=>u.pathname==='/api/rasters').length,beforeZoom+1,'a new relief level requests exactly one mosaic');
 await page.evaluate(()=>zoom(.5));await ready();await terrainReady();await loaded();
 await el('mode-seabed').click();
 assert((await pixel(18.046,59.067))[2]>100);
 const reads=()=>requests.filter(u=>u.pathname==='/api/rasters').length;
 const before=reads();
 await page.evaluate(()=>load());await ready();
 assert.equal(reads(),before,'hidden aerial images must not be fetched on the seabed');
 await el('mode-surface').click();
 await terrainReady();await loaded();
 assert.equal(reads(),before+1);
 await check();
 await el('tools-tab').click();await el('compare-start').click();
 await page.waitForFunction(()=>compare.id==='b');
 assert.equal(reads(),before+1,'comparison suspends aerial requests');
 await el('compare-close').click();
 await loaded();
 assert.equal(reads(),before+2,'comparison restores the last viewport');
 await check();
 await el('layers-tab').click();
 await el('imagery-on').uncheck();
 assert((await pixel(18.046,59.067))[2]>100);

 const waitForBase=()=>page.waitForFunction(()=>{
  const [x,y]=screen([18.046,59.067]),[r,g]=ctx.getImageData(x,y,1,1).data;
  return r>215&&g<40;
 });
 const checkDetail=async()=>{
  const yellow=await pixel(18.046,59.067),red=await pixel(18.059,59.067),green=await pixel(18.046,59.033);
  assert(yellow[0]>215&&yellow[1]>215&&yellow[2]<40,'detail drawn above the base '+yellow);
  assert(red[0]>215&&red[1]<40,'base retained east of the clipped detail '+red);
  assert(green[1]>215&&green[0]<40,'base retained south of the clipped detail '+green);
 };
 // The centre comes fourth in the server list. Its detail stays blocked
 // until the test has observed the underlying image on the actual canvas.
 async function progressive(id){
  rasters=[
   {tile:'PTEST',image:id+2,bits:21,bbox:[18.001,59.002,18.009,59.009]},
   {tile:'PTEST',image:id+3,bits:21,bbox:[18.087,59.087,18.099,59.098]},
   {tile:'PTEST',image:id+4,bits:21,bbox:[18.005,59.084,18.012,59.092]},
   {...base,image:id},{...inset,image:id+1}
  ];
  const release=hold(id+1),start=requests.length;
  const waiting=page.waitForRequest(r=>new URL(r.url()).searchParams.get('image')===String(id+1));
  await el('imagery-on').check();
  await waiting;await waitForBase();
  assert.equal(await el('imagery-status').getAttribute('aria-busy'),'true');
  const order=requests.slice(start).filter(u=>u.pathname==='/api/raster').map(u=>Number(u.searchParams.get('image')));
  assert(order.slice(0,3).includes(id),'prioritize centre before distant images: '+order);
  assert(order.indexOf(id)<order.indexOf(id+1),'base before overlapping inset');
  await check();
  release();await loaded();
  await checkDetail();
  await el('imagery-on').uncheck();
 }
 await el('view-2d').click();await ready();
 await progressive(10);
 await el('view-3d').click();await ready();await terrainReady();
 await progressive(20);

 // An aborted request must not publish after a new load starts.
 rasters=[{...base,image:30},{...inset,image:31}];
 const release=hold(31);
 const waiting=page.waitForRequest(r=>new URL(r.url()).searchParams.get('image')==='31');
 await el('imagery-on').check();await waiting;await waitForBase();
 await el('imagery-on').uncheck();
 assert.equal(await el('imagery-status').getAttribute('aria-busy'),'false');
 rasters=[base];
 await el('imagery-on').check();await loaded();
 release();
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await check();
 await el('imagery-on').uncheck();
 failures.add(40);
 rasters=[{...base,image:40},{...inset,image:41}];
 await el('imagery-on').check();
 await page.waitForFunction(()=>document.getElementById('imagery-status').textContent.includes('Partial aerial coverage'));
 assert.equal(await el('imagery-status').getAttribute('aria-busy'),'false');
 const remaining=await pixel(18.046,59.067);
 assert(remaining[0]>215&&remaining[1]>215&&remaining[2]<40,'missing base unblocks valid detail');
 console.log('Aerial mosaic passed: progressive 2D and WebGL, centre priority, clipping, cancellation, fallback, cache and visibility');
},{api}).catch(e=>{console.error(e);process.exitCode=1});
