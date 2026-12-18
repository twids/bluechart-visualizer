/* SPDX-License-Identifier: GPL-3.0-only */
// Optional measurements for a live chart. No captures, map data or places
// are written to disk. Timings are observations, never fixed pass thresholds.
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const url=new URL(process.env.BLUECHART_URL||'http://127.0.0.1:8765/');
url.searchParams.set('view','2d');
url.searchParams.set('pitch','0');
url.searchParams.set('yaw','0');
(async()=>{
 const browser=await chromium.launch({channel:process.env.BLUECHART_BROWSER||'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1540,height:910},deviceScaleFactor:1});
  page.setDefaultTimeout(30000);
  const el=id=>page.locator('#'+id),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
   window.readiness={};
   const observer=new MutationObserver(changes=>{
    for(const {target,attributeName} of changes){
     const t=performance.now();
     if(attributeName==='aria-busy'&&target.id==='chart'&&target.getAttribute('aria-busy')==='false')readiness.chart=t;
     if(target.id==='terrain-status'&&target.getAttribute('aria-busy')==='false')readiness.terrain=t;
     if(target.id==='chart'&&target.dataset.renderer==='webgl')readiness.first3D??=t;
    }
   });
   observer.observe(document,{subtree:true,attributes:true,attributeFilter:['aria-busy','data-renderer']});
  });
  async function record(name,stamp=0,three=false){
   await page.waitForFunction(({stamp,three})=>{
    const chart=document.getElementById('chart');
    return readiness.chart>=stamp&&document.getElementById('active-chart')?.textContent.length>0&&
     chart.getAttribute('aria-busy')==='false'&&(!three||
     chart.dataset.renderer==='webgl'&&document.getElementById('terrain-status').getAttribute('aria-busy')==='false');
   },{stamp,three});
   console.log(name,await page.evaluate(({stamp,three})=>{
    const result={chartMs:Math.round(readiness.chart-stamp)};
    if(three){
     if(readiness.first3D>=stamp)result.firstReliefMs=Math.round(readiness.first3D-stamp);
     result.settledMs=Math.round(Math.max(readiness.terrain,readiness.chart)-stamp);
    }
    const assets=performance.getEntriesByType('resource').filter(r=>r.startTime>=stamp&&/\.(js|css)$/.test(new URL(r.name).pathname));
    if(assets.length)result.assetKiB=Math.round(assets.reduce((sum,r)=>sum+r.transferSize,0)/1024);
    return result;
   },{stamp,three}));
  }
  await page.goto(url.origin);await record('Overview');
  await page.reload();await record('Repeat overview');
  await page.goto(url.href);await record('Detail view');
  for(const id of ['zoom-in','zoom-out','view-3d']){
   const start=await el(id).evaluate(node=>{const t=performance.now();node.click();return t});
   await record(id,start,id==='view-3d');
  }
  const box=await el('chart').boundingBox();
  for(const direction of [1,-1,1]){
   const x=box.x+box.width*.5,y=box.y+box.height*.48;
   await page.mouse.move(x,y);await page.mouse.down();
   await page.mouse.move(x+42*direction,y,{steps:4});
   const start=await page.evaluate(()=>performance.now());
   await page.mouse.up();await record('Pan release',start,true);
  }
  if(process.env.BLUECHART_PLACE){
   for(const name of ['Suggestions','Repeat suggestions']){
    const ms=await el('place-query').evaluate((input,query)=>new Promise((resolve,reject)=>{
     input.focus();
     const list=document.getElementById('search-results');
     const timeout=setTimeout(()=>reject(Error('Expected a place with results')),10000);
     const observer=new MutationObserver(()=>{
      if(!list.children.length)return;
      observer.disconnect();clearTimeout(timeout);
      requestAnimationFrame(()=>resolve(Math.round(performance.now()-start)));
     });
     observer.observe(list,{childList:true});
     const start=performance.now();
     input.value=query;input.dispatchEvent(new Event('input',{bubbles:true}));
    }),process.env.BLUECHART_PLACE);
    console.log(name,{firstFrameMs:ms});
   }
   await el('search-clear').click();
  }
  await el('view-2d').click();await page.waitForFunction(()=>document.getElementById('map-loading').hidden);
  await el('route-tab').click();await el('route-manual').click();
  const map=await el('chart').boundingBox();
  for(const [x,y] of [[.35,.3],[.54,.46],[.64,.72]])await page.mouse.click(map.x+x*map.width,map.y+y*map.height);
  await el('route-finish').click();
  await el('route-fly').click();
  await page.waitForFunction(()=>+document.getElementById('flight-position').value>140&&document.getElementById('chart').dataset.renderer==='webgl');
  const motion=await page.evaluate(()=>new Promise(resolve=>{
   let count=0,last=null;
   const start=performance.now();
   function frame(now){
    const pose=center.join(',');
    if(last!==pose){count++;last=pose}
    if(now-start<3600)requestAnimationFrame(frame);
    else resolve({changedViews:count,ms:Math.round(now-start),viewsPerSecond:Math.round(count*10000/(now-start))/10});
   }
   requestAnimationFrame(frame);
  }));
  console.log('Route preview',motion);
  assert(motion.changedViews>1);
  await el('flight-stop').click();
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
