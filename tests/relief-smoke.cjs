/* SPDX-License-Identifier: GPL-3.0-only */
// Opt-in integration test. Supply the URL of a chart view with DEM coverage.
// With BLUECHART_WEB=local, use the working tree for UI assets only.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {chromium} = require('playwright');
const {assetFor} = require('./assets.cjs');
const url = new URL(process.env.BLUECHART_URL || 'http://127.0.0.1:8765/');
Object.entries({view:'3d',mode:'surface',pitch:'45',relief:'1'}).forEach(([k,v])=>url.searchParams.set(k,v));
(async()=>{
 const browser=await chromium.launch({channel:process.env.BLUECHART_BROWSER||'msedge',args:['--enable-unsafe-swiftshader']});
 try {
  const page=await browser.newPage({viewport:{width:1540,height:910},deviceScaleFactor:1});
  const errors=[],sizes=new Set();
  page.on('pageerror', e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text())});
  page.on('response', r=>{
   const u=new URL(r.url());
   if(u.pathname==='/api/terrain'&&r.ok())sizes.add(u.searchParams.get('size'));
   if(u.pathname.startsWith('/api/')&&!r.ok()&&r.status()!==409)errors.push(u.pathname+' '+r.status());
  });
  if(process.env.BLUECHART_WEB==='local')await page.route(url.origin+'/**',route=>{
   const asset=assetFor(new URL(route.request().url()).pathname);
   if(asset)return route.fulfill({path:asset.file,contentType:asset.type});
   return route.continue();
  });
  const ready=async()=>{
   await page.waitForFunction(()=>document.querySelector('#chart')?.dataset.renderer==='webgl'&&document.querySelector('#terrain-status').getAttribute('aria-busy')==='false'&&document.querySelector('#chart').getAttribute('aria-busy')==='false',null,{timeout:45000});
   console.log(await page.locator('#terrain-status').textContent(),await page.locator('#stats').textContent());
  };
  const capture=async mode=>{
   if(!process.env.BLUECHART_CAPTURE)return;
   const dest=path.resolve(__dirname,'../artifacts');
   fs.mkdirSync(dest,{recursive:true});
   await page.screenshot({path:path.join(dest,'relief-'+mode+'-private.png')});
  };
  await page.goto(url.href);
  try{await ready()}catch(e){
   console.error(errors,await page.locator('#status, #terrain-status, #error-list').allTextContents());
   throw e;
  }
  assert(sizes.has('129'));
  await capture('surface');
  if(!await page.locator('#mode-seabed').isVisible())await page.locator('#view-options').click();
  await page.locator('#mode-seabed').click();
  await ready();
  assert.equal(new URL(page.url()).searchParams.get('mode'),'seabed');
  await capture('seabed');
  await page.locator('#theme').click();
  await page.locator('#language').click();
  assert.equal(await page.locator('html').getAttribute('lang'),'sv');
  await capture('night');
  await page.reload();await ready();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.equal(await page.locator('html').getAttribute('lang'),'sv');
  assert.equal(await page.locator('#mode-seabed').getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.querySelector('#chart').clientWidth<=390);
  await page.waitForTimeout(500);
  await ready();await capture('mobile');
  assert.equal((await page.locator('#chart').boundingBox()).width,390);
  assert.equal(await page.locator('#sidebar').isHidden(),true);
  assert.deepEqual(errors,[]);
  console.log('Relief and shared-view smoke checks passed', Array.from(sizes));
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
