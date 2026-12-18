/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Real multi-touch events in Chromium against the local viewer and synthetic API.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {assetFor} = require('./assets.cjs');
const origin = 'http://127.0.0.1';
const bbox = [17.5,58.5,18.5,59.5];
const api = {
  '/api/build-status':{search:false,overview:false},
  '/api/charts':{default_chart:'test',charts:[{id:'test',title:'Test',status:'supported',role:'base'}]},
  '/api/metadata':{initial_bbox:bbox,coverage_bbox:bbox,coverage_bounds:bbox,limitations:[],warnings:[]},
  '/api/features':{chart_id:'test',chart_title:'Test',warnings:[],
    features:[{kind:'polygon',type:0x10302,coords:[[17,58],[19,58],[19,60],[17,60]],tile:'MTEST'}],
    stats:{features:1,subdivisions:1,bytes_read:40,seconds:.01,effective_bits:24}},
  '/api/photos':{chart_id:'test',photos:[],in_view:0,total:0},
  '/api/terrain':{available:0}
};

async function exercise(page, touch, tilted) {
  await page.goto(origin+'/?chart=test&lon=18&lat=59&scale=40000&relief=0&view='+(tilted?'3d&pitch=45':'2d'));
  const ready = () => page.waitForFunction(() => document.getElementById('map-loading').hidden &&
    document.getElementById('status').textContent === 'Chart loaded');
  await ready();
  await page.locator('#route-tab').click();
  await page.locator('#route-manual').click();
  const box = await page.locator('#chart').boundingBox();
  const x = Math.round(box.x + box.width/2), y = Math.round(box.y + box.height/2);
  const local = [x-box.x,y-box.y];
  const anchor = await page.evaluate(([u,v]) => coord(u,v),local);
  const a = {x:x-70,y,id:1}, b = {x:x+70,y,id:2};
  await touch('touchStart',[a]);
  await touch('touchStart',[a,b]);
  // Spread from span 140 to 180, turn CCW, translate centroid by (40,45).
  await touch('touchMove',[{x:x-32,y:y+99,id:1},{x:x+112,y:y-9,id:2}]);
  await touch('touchEnd',[]);
  await ready();
  const result = await page.evaluate(anchor => ({
    scale, yaw, pitch, screen:screen(anchor), points:routePoints.length, zoom:window.visualViewport.scale
  }),anchor);
  assert.equal(result.zoom,1,'chart gesture must not zoom the browser viewport');
  assert.equal(result.points,0,'neither touch may place a route point');
  assert.equal(result.pitch,tilted ? 45 : 0);
  assert.ok(Math.abs(result.scale/40000 - 180/140) < .001, 'pinch scale');
  assert.ok(Math.abs(result.yaw - Math.atan2(54,72)) < .001,'twist direction');
  assert.ok(Math.hypot(result.screen[0]-local[0]-40,result.screen[1]-local[1]-45) < 1,'centroid drift');

  await page.touchscreen.tap(x,y);
  const original = await page.evaluate(() => routePoints);
  assert.equal(original.length,1,'a separate one-finger tap still adds a point');
  const moved = {x:x-32,y:y+24,id:1};
  await touch('touchStart',[{x,y,id:1}]);
  await touch('touchMove',[moved]);
  await page.waitForFunction(p => routePoints[0][0] !== p[0] || routePoints[0][1] !== p[1],original[0]);
  await touch('touchStart',[moved,b]);
  await touch('touchCancel',[]);
  await ready();
  assert.deepEqual(await page.evaluate(() => routePoints),original,'a second finger cancels a point drag');
}

async function main() {
  const browser = await chromium.launch({headless:true,channel:process.env.BLUECHART_BROWSER || 'msedge'});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:850},hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (Object.hasOwn(api,url.pathname)) return route.fulfill({json:api[url.pathname]});
        if (url.pathname === '/favicon.ico') return route.fulfill({status:204});
        const asset = assetFor(url.pathname);
        if (asset) return route.fulfill({path:asset.file,contentType:asset.type});
      }
      errors.push('Unexpected request: '+url.href);
      return route.abort();
    });
    const session = await page.context().newCDPSession(page);
    const touch = (type,touchPoints) => session.send('Input.dispatchTouchEvent',{type,touchPoints});
    for (const tilted of [false,true]) await exercise(page,touch,tilted);
    assert.deepEqual(errors,[]);
    console.log('Touch browser checks passed: 2D and 3D pinch, pan, twist, route picking and cancellation');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
