/* SPDX-License-Identifier: GPL-3.0-only */
// Opt-in smoke test for an installation with two base charts and imagery.
// Use a URL centered on a covered harbour. Captures are opt-in and private.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const {assetFor}=require('./assets.cjs');
const url=new URL(process.env.BLUECHART_URL||'http://127.0.0.1:8765/');
url.searchParams.set('view','2d');
url.searchParams.set('yaw','0');
(async()=>{
 const browser=await chromium.launch({channel:process.env.BLUECHART_BROWSER||'msedge',args:['--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1540,height:910},deviceScaleFactor:1});
  page.setDefaultTimeout(30000);
  const el=id=>page.locator('#'+id),errors=[];
  const files=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{
   const p=new URL(r.url()).pathname;
   if(p==='/api/raster'&&r.ok())files.push(p);
   if(p.startsWith('/api/')&&!r.ok()&&r.status()!==409)errors.push([r.status(),p]);
  });
  const capture=async name=>{
   if(process.env.BLUECHART_CAPTURE!=='1')return;
   const dest=path.resolve(__dirname,'../artifacts');
   fs.mkdirSync(dest,{recursive:true});
   await page.screenshot({path:path.join(dest,'explore-'+name+'-private.png')});
  };
  if(process.env.BLUECHART_WEB==='local')await page.route(url.origin+'/**',route=>{
   const asset=assetFor(new URL(route.request().url()).pathname);
   if(asset)return route.fulfill({path:asset.file,contentType:asset.type});
   return route.continue();
  });
  await page.goto(url.href);
  await page.waitForFunction(()=>visibleChart&&document.getElementById('chart').getAttribute('aria-busy')==='false');
  assert.equal(files.length,0);
  await el('imagery-on').check();
  await page.waitForFunction(()=>document.getElementById('imagery-status').getAttribute('aria-busy')==='false');
  console.log('Aerial coverage',await el('imagery-status').textContent(),files.length);
  assert(files.length>0&&files.length<=96);
  await capture('imagery');
  await el('view-3d').click();
  await page.waitForFunction(()=>terrainLayer.visible&&document.getElementById('terrain-status').getAttribute('aria-busy')==='false'&&document.getElementById('imagery-status').getAttribute('aria-busy')==='false');
  await capture('surface');
  await el('imagery-on').uncheck();
  await el('tools-tab').click();await el('compare-start').click();
  await page.waitForFunction(()=>compare.id&&document.getElementById('chart').getAttribute('aria-busy')==='false');
  await capture('compare');
  await el('compare-close').click();
  const box=await el('chart').boundingBox();
  await el('route-tab').click();await el('route-manual').click();
  for(const [x,y] of [[.35,.3],[.54,.46],[.64,.72]]){
   const u=box.x+x*box.width,v=box.y+y*box.height;
   await page.mouse.click(u,v);
  }
  await el('route-finish').click();
  await page.waitForFunction(()=>routeResult?.coords.length===3&&document.querySelector('#route-depth').textContent&&!document.querySelector('#route-depth').textContent.startsWith('Reading'));
  await el('route-profile').click();
  await page.waitForFunction(()=>document.querySelectorAll('#profile-graph .profile-line').length>0);
  await el('profile-cursor').fill('425');
  console.log('Profile',await el('profile-status').textContent());
  await capture('profile');
  await el('profile-close').click();await el('route-fly').click();
  await page.waitForFunction(()=>+document.getElementById('flight-position').value>40&&terrainLayer.visible);
  await el('flight-play').click();await el('flight-position').fill('6200');
  await page.waitForFunction(()=>document.getElementById('chart').getAttribute('aria-busy')==='false'&&document.getElementById('terrain-status').getAttribute('aria-busy')==='false');
  await capture('preview');
  await el('flight-stop').click();
  assert.equal(await el('view-2d').getAttribute('aria-pressed'),'true');
  await el('route-clear').click();
  assert.deepEqual(errors,[]);
  console.log('Aerial coverage, 3D imagery, comparison, profile and playback passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
