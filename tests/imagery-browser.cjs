/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
let jpeg;
const api=async(url,route)=>{
 const p=url.searchParams;
 if(url.pathname==='/api/rasters'){
  assert.equal(p.get('chart'),'a');
  return {chart_id:'a',total:1,in_view:1,rasters:[{tile:'PTEST',image:3,bits:21,bbox:[18.03,59.02,18.085,59.08],
   clip:[[18.03,59.02],[18.062,59.02],[18.062,59.08],[18.03,59.08]]}]};
 }
 if(url.pathname==='/api/raster'){
  assert.equal(p.get('chart'),'a');assert.equal(p.get('tile'),'PTEST');assert.equal(p.get('image'),'3');
  await route.fulfill({contentType:'image/jpeg',body:jpeg});return true;
 }
 if(url.pathname==='/api/terrain'){
  const n=Number(p.get('size'));
  return {chart_id:'a',width:n,height:n,bounds:p.get('bbox').split(',').map(Number),available:n*n,
    elevations_m:Array(n*n).fill(-6),source_spacing_m:[20,20]};
 }
};
run(async({page,requests,ready})=>{
 const el=id=>page.locator('#'+id);
 jpeg=Buffer.from(await page.evaluate(()=>{
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');canvas.width=canvas.height=64;
  ctx.fillStyle='#ff0000';ctx.fillRect(0,0,64,32);ctx.fillStyle='#00ff00';ctx.fillRect(0,32,64,32);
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
 await page.waitForFunction(()=>document.getElementById('imagery-status').textContent.includes('Chart imagery'));
 await check();
 await el('view-3d').click();await ready();
 await page.waitForFunction(()=>terrainLayer.visible);
 await check();
 assert.equal(requests.filter(u=>u.pathname==='/api/raster').length,1,'same JPEG cached across perspectives');
 await el('mode-seabed').click();
 assert((await pixel(18.046,59.067))[2]>100);
 const reads=()=>requests.filter(u=>u.pathname==='/api/rasters').length;
 const before=reads();
 await page.evaluate(()=>load());await ready();
 assert.equal(reads(),before,'hidden aerial images must not be fetched on the seabed');
 await el('mode-surface').click();
 await page.waitForFunction(()=>document.getElementById('imagery-status').textContent.includes('Chart imagery'));
 assert.equal(reads(),before+1);
 await check();
 await el('tools-tab').click();await el('compare-start').click();
 await page.waitForFunction(()=>compare.id==='b');
 assert.equal(reads(),before+1,'comparison suspends aerial requests');
 await el('compare-close').click();
 await page.waitForFunction(()=>document.getElementById('imagery-status').textContent.includes('Chart imagery'));
 assert.equal(reads(),before+2,'comparison restores the last viewport');
 await check();
 await el('layers-tab').click();
 await el('imagery-on').uncheck();
 assert((await pixel(18.046,59.067))[2]>100);
 console.log('Aerial mosaic passed: opt-in, north-up, clip, WebGL alignment, cache and visibility');
},{api}).catch(e=>{console.error(e);process.exitCode=1});
