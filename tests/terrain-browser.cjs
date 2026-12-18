/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Playwright regression for the actual local viewer and vendored WebGL modules.
// The server exposes synthetic JSON and web assets only. No IMG files are read.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const {Camera} = require('../web/view.js');

const sx = 111320 * Math.cos(59 * Math.PI / 180), sy = 111320;
const ll = (x, y) => [18 + x/sx, 59 + y/sy];
const polygon = (type, vertices) => ({kind:'polygon', type, tile:'MTEST', coords:vertices.map(([x,y]) => ll(x,y))});
const mark = (type, x, y) => ({kind:'point', type, tile:'MTEST', coords:[ll(x,y)]});
const features = [
  polygon(0x10101, [[-2000,-2000],[-260,-2000],[-230,-275],[-256,-85],[-222,40],[-250,2000],[-2000,2000]]),
  // The elevation grid is negative everywhere under this tiny island.
  polygon(0x10101, [[-24,-6],[-9,-17],[19,-13],[26,1],[9,17],[-17,14]]),
  polygon(0x10302, [[45,-2000],[2000,-2000],[2000,2000],[45,2000]]),
  mark(0x10100, -355, 210), mark(0x10206, -155, 110),
  mark(0x10207, 130, 205), mark(0x10200, -158, -198)
];
const titles = {dem:'Test islands', blank:'No elevations'};
const cover = [17.5, 58.5, 18.5, 59.5];
const reads = [], errors = [];
function elevation(lon, lat) {
  const x = (lon - 18) * sx, y = (lat - 59) * sy;
  if (x > 212 && x < 385 && y > -310 && y < 72) return null;
  if (x < -228) return 29 + 15*Math.cos(x/53) + 10*Math.sin(y/38);
  if (x > 50 && x < 172 && y < 40 && y > -320) return -23.6;
  return -24 + 11*Math.cos(x/49) - 7*Math.sin(y/53);
}
function terrain(params) {
  const chart = params.get('chart'), size = Number(params.get('size'));
  const bounds = params.get('bbox').split(',').map(Number);
  assert.ok(Object.hasOwn(titles, chart));
  assert.ok([65,129].includes(size), 'bounded terrain tile size');
  assert.ok(bounds.length === 4 && bounds.every(Number.isFinite));
  const [west, south, east, north] = bounds;
  assert.ok(east > west && north > south);
  reads.push({chart, size, bounds});
  const values = [];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const z = chart === 'blank' ? null : elevation(west+(east-west)*i/(size-1), north-(north-south)*j/(size-1));
    values.push(z === null ? z : Math.round(z*10)/10);
  }
  return {chart_id:chart, source:'chart_dem', width:size, height:size, bounds, elevations_m:values,
          available:values.filter(z => z !== null).length, blocks:1};
}

const {serveAsset} = require('./assets.cjs');
const server = http.createServer((request, response) => {
  const json = data => {response.setHeader('Content-Type','application/json'); response.end(JSON.stringify(data));};
  try {
    const {pathname,searchParams:p} = new URL(request.url, 'http://localhost');
    const chart = p.get('chart') === 'blank' ? 'blank' : 'dem';
    switch (pathname) {
      case '/api/build-status': return json({search:false,overview:false});
      case '/api/charts': return json({default_chart:'dem', charts:Object.entries(titles).map(([id,title]) =>
        ({id, title, status:'supported', role:'base'}))});
      case '/api/metadata': return json({initial_bbox:cover, coverage_bbox:cover, coverage_bounds:cover, limitations:[], warnings:[]});
      case '/api/features': return json({chart_id:chart, chart_title:titles[chart], features, warnings:[],
        stats:{features:features.length, subdivisions:1, bytes_read:1024, seconds:.01, effective_bits:24}});
      case '/api/photos': return json({chart_id:chart, photos:[], in_view:0, total:0});
      case '/api/terrain': return json(terrain(p));
      case '/favicon.ico': response.writeHead(204); return response.end();
    }
    serveAsset(pathname,response);
  } catch (error) {
    errors.push(error.message + ' ' + request.url);
    response.writeHead(500);
    response.end();
  }
});

const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function settled(page, renderer, coverage) {
  await page.waitForFunction(([renderer, coverage]) => {
    const terrain = document.getElementById('terrain-status');
    return document.getElementById('map-loading').hidden &&
      document.getElementById('chart').dataset.renderer === renderer &&
      terrain.getAttribute('aria-busy') === 'false' && terrain.dataset.coverage === coverage;
  }, [renderer, coverage]);
  await frame(page);
}
// Project a geographic sample onto the chart plane independently of the
// renderer. Read the actual composited pixels at the current backing ratio.
async function position(page, x, y) {
  const box = await page.locator('#chart').boundingBox(), p = new URL(page.url()).searchParams;
  const project = ([lon,lat]) => [lon, 180/Math.PI*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))];
  const camera = new Camera({width:box.width, height:box.height, center:project([+p.get('lon'),+p.get('lat')]),
    scale:+p.get('scale'), pitch:+p.get('pitch'), yaw:+p.get('yaw')});
  const [u,v] = camera.screen(project(ll(x,y)));
  assert.ok(u>0 && u<box.width && v>0 && v<box.height, 'sample lies inside chart');
  return {u, v, left:box.x+u, top:box.y+v};
}
async function sample(page, x, y, radius=3) {
  const point = await position(page,x,y);
  return page.locator('#chart').evaluate((canvas, {u,v,radius}) => {
    const {width,height} = canvas.getBoundingClientRect();
    const w = canvas.width/width, h = canvas.height/height;
    const data = canvas.getContext('2d').getImageData((u-radius)*w,(v-radius)*h,2*radius*w,2*radius*h).data;
    const mean = [0,0,0], colors = new Set();
    let hash = 0;
    for (let i=0; i<data.length; i+=4) {
      for (let j=0; j<3; j++) mean[j] += data[i+j] * 4 / data.length;
      const rgb = data[i]*65536 + data[i+1]*256 + data[i+2];
      colors.add(rgb);
      hash = Math.imul(hash ^ rgb, 16777619);
    }
    return {mean:mean.map(Math.round), colors:colors.size, hash};
  }, {...point,radius});
}
async function checkIsland(page) {
  const {mean:[r,g,b]} = await sample(page,0,0);
  assert.ok(Math.max(r,g) > b+4, 'land must survive a negative DEM sample, island RGB ' + [r,g,b]);
  const {mean:water} = await sample(page,115,-135);
  assert.ok(water[2] > water[0]+4, 'test water must be distinct from land, RGB ' + water);
}
async function hover(page, x, y) {
  const p = await position(page,x,y);
  await page.mouse.move(p.left, p.top);
  const tip = page.locator('#tooltip');
  return (await tip.isVisible()) ? tip.innerText() : '';
}
async function capture(page, name) {
  if (process.env.BLUECHART_CAPTURE !== '1') return;
  const out = path.resolve(__dirname,'../artifacts');
  fs.mkdirSync(out,{recursive:true});
  await page.screenshot({path:path.join(out,'terrain-'+name+'-synthetic.png')});
}

async function check(page, base, webgl) {
  const status = page.locator('#terrain-status');
  if(webgl)await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,options){
      const gl=original.apply(this,arguments);
      if(type==='webgl2'&&options?.premultipliedAlpha)window.contextLoss=gl?.getExtension('WEBGL_lose_context');
      return gl;
    };
  });
  let release,terrainRequests=0;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) {
      errors.push('Unexpected request outside fixture: '+url.origin);
      return route.abort();
    }
    if (webgl && url.pathname === '/api/terrain' && ++terrainRequests>2) await pending;
    return route.continue();
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status()+' '+r.url()); });
  try {
    await page.goto(base+'/?lon=18&lat=59&scale=40000&chart=dem&view=3d&pitch=45&yaw=0');
    assert.equal(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), webgl,
      'expected browser context availability');
    if (webgl) await page.waitForFunction(()=>document.getElementById('chart').dataset.renderer==='webgl'&&
      document.getElementById('terrain-status').getAttribute('aria-busy')==='true');
  } finally { release(); }
  if (!webgl) {
    await settled(page,'flat','unavailable');
    assert.match(await status.textContent(), /WebGL unavailable/i);
    await checkIsland(page);
    await capture(page,'fallback');
    return;
  }
  await settled(page,'webgl','partial');
  assert.match(await status.textContent(), /DEM/);
  assert.ok(reads.length > 0 && reads.every(r => r.chart === 'dem'));
  const firstReads = reads.length;
  await page.evaluate(()=>{
    const make=TerrainGrid.mask;
    window.maskBuilds=0;
    TerrainGrid.mask=(...args)=>{window.maskBuilds++;return make(...args)};
    schedule(0);
  });
  await settled(page,'webgl','partial');
  assert.equal(await page.evaluate(()=>maskBuilds),0,'fresh feature objects reuse identical terrain meshes');
  assert.equal(await page.locator('#mode-surface').getAttribute('aria-pressed'),'true');
  await checkIsland(page);
  const hill = await sample(page,-365,-115,40);
  assert.ok(hill.colors > 8, 'relief must show variation inside a single land polygon');
  await capture(page,'surface');
  assert.match(await hover(page,-155,110), /Beacon/i, 'water-level mark remains selectable');
  const gap = await sample(page,295,-140), known = await sample(page,115,-135);
  await page.locator('#view-options').click();
  const coverage = page.locator('#show-coverage');
  await coverage.check();
  await settled(page,'webgl','partial');
  assert.notEqual((await sample(page,295,-140)).hash, gap.hash, 'coverage overlay highlights the gap');
  assert.equal((await sample(page,115,-135)).hash, known.hash, 'coverage overlay leaves known data intact');
  await coverage.uncheck();
  await settled(page,'webgl','partial');
  assert.equal((await sample(page,295,-140)).hash, gap.hash, 'coverage overlay can be removed');
  const relief = page.locator('#show-relief');
  await relief.uncheck();
  await settled(page,'flat','disabled');
  await checkIsland(page);
  await relief.check();
  await settled(page,'webgl','partial');
  assert(await page.evaluate(()=>maskBuilds>0),'discarded meshes must be rebuilt');
  assert.equal(reads.length, firstReads, 're-enabling relief reuses cached tiles');
  const height = page.locator('#height-scale');
  await height.press(await height.inputValue() === '1' ? 'End' : 'Home');
  await settled(page,'webgl','partial');
  assert.notEqual((await sample(page,-365,-115,40)).hash, hill.hash, 'height scale affects land');
  await page.locator('#mode-seabed').click();
  await settled(page,'webgl','partial');
  assert.equal(await page.locator('#mode-seabed').getAttribute('aria-pressed'),'true');
  const depth = page.locator('#depth-scale');
  await depth.press('Home');
  await settled(page,'webgl','partial');
  await checkIsland(page);
  assert.match(await hover(page,115,-135), /DEM/i, 'sample source shown at known seabed');
  assert.match(await page.locator('#tooltip').innerText(), /23[.,]6/, 'known seabed height in metres');
  assert.doesNotMatch(await hover(page,295,-140), /DEM[^\n]*\d\s*m\b/i, 'do not interpolate across a coverage gap');
  const bed = await sample(page,20,-260,42);
  await depth.press('End');
  await settled(page,'webgl','partial');
  assert.notEqual((await sample(page,20,-260,42)).hash, bed.hash, 'depth scale affects bathymetry');
  assert.equal(reads.length, firstReads, 'mode and exaggeration reuse loaded elevation tiles');
  await capture(page,'seabed');

  const start = await position(page,0,0);
  await page.mouse.move(start.left,start.top);
  assert.equal(await page.evaluate(p=>document.elementFromPoint(p.left,p.top).id,start),'chart','the map centre accepts pointer input');
  await page.mouse.down({button:'right'});
  assert.equal(await page.locator('#view-settings').isHidden(),true,'dragging the map dismisses settings');
  await page.mouse.move(start.left+116,start.top,{steps:4});
  await page.waitForFunction(()=>document.getElementById('chart').dataset.quality==='moving');
  await page.mouse.up({button:'right'});
  await page.waitForFunction(() => Math.abs(Number(new URL(location.href).searchParams.get('yaw'))) > .05);
  await settled(page,'webgl','partial');
  assert.equal(await page.locator('#chart').getAttribute('data-quality'),'full');
  await page.locator('#north').click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('yaw') === '0');
  await settled(page,'webgl','partial');
  await page.locator('#mode-surface').click();
  await settled(page,'webgl','partial');
  await checkIsland(page);
  const beforeLoss=reads.length;
  await page.evaluate(()=>window.contextLoss.loseContext());
  await settled(page,'flat','unavailable');
  await page.evaluate(()=>window.contextLoss.restoreContext());
  await settled(page,'webgl','partial');
  assert.equal(reads.length,beforeLoss,'restore rebuilds the scene from cached grids without a pan');
  await checkIsland(page);
  await page.locator('#chart-select').selectOption('blank');
  await settled(page,'flat','none');
  assert.ok(reads.some(r => r.chart === 'blank'), 'tile cache respects chart identity');
  assert.match(await status.textContent(), /No DEM heights/i);
  await checkIsland(page);
  await page.locator('#view-3d').click();
  await page.locator('#view-3d[aria-pressed="false"]').waitFor();
  assert.equal(await page.locator('#view-tilt').isVisible(),false);
}

async function main() {
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:'+server.address().port;
  try {
    for (const webgl of [true,false]) {
      const args = webgl ? ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl'] : ['--disable-webgl'];
      const browser = await chromium.launch({headless:true, channel:process.env.BLUECHART_BROWSER || 'msedge', args});
      try {
        const page = await browser.newPage({viewport:{width:1366,height:850},deviceScaleFactor:1,serviceWorkers:'block'});
        page.setDefaultTimeout(15000);
        try {
          await check(page,base,webgl);
          assert.deepEqual(errors,[]);
          if(webgl){
            const stale=await browser.newPage();
            await stale.route('**/relief.js',route=>route.fulfill({status:404}));
            await stale.goto(base+'/?lon=18&lat=59&scale=40000&chart=dem&view=3d&pitch=45&yaw=0');
            await settled(stale,'flat','unavailable');
            assert.match(await stale.locator('#terrain-status').textContent(),/Reload the page/);
            await stale.close();
          }
        } catch (error) {
          console.error({webgl, errors, requests:reads.length, state:await page.evaluate(() => ({
            chart:document.getElementById('status')?.textContent,
            terrain:document.getElementById('terrain-status')?.outerHTML,
            renderer:document.getElementById('chart')?.dataset.renderer
          })).catch(() => null)});
          await capture(page,'failure');
          throw error;
        }
      } finally { await browser.close(); }
    }
    console.log('Terrain checks passed: WebGL, coast, elevation gaps, scaling, caching, inspection, rotation and flat fallback');
  } finally { server.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
