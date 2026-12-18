// Runs the actual viewer against synthetic API fixtures; contains no chart data.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {chromium}=require('playwright');
const {serveAsset}=require('./assets.cjs');
const root=path.resolve(__dirname,'..');
const polygon=(type,coords)=>({kind:'polygon',type,coords,tile:'MTEST'});
const point=(type,coords,extra={})=>({kind:'point',type,coords:[coords],tile:'MTEST',...extra});
const features=[
 polygon(0x10101,[[18,59],[18.05,59],[18.05,59.1],[18,59.1]]),
 polygon(0x10302,[[18.05,59],[18.1,59],[18.1,59.1],[18.05,59.1]]),
 polygon(0x10507,[[18.06,59.01],[18.09,59.01],[18.09,59.035],[18.06,59.035]]),
 {kind:'line',type:0x10507,coords:[[18.06,59.01],[18.09,59.01]],label:'FARTBEGRÄNSNING,8 KNOP',tile:'MTEST'},
 {...polygon(0x1050e,[[18.01,59.01],[18.03,59.01],[18.03,59.02],[18.01,59.02]]),label:'MAX 7 KN 15/5 - 31/8'},
 polygon(0x1050e,[[18.06,59.065],[18.085,59.065],[18.085,59.075],[18.06,59.075]]),
 point(0x10500,[18.07,59.07],{label:'8 Kn'}),
 {kind:'line',type:0x10402,coords:[[18.01,59.05],[18.09,59.05]],tile:'MTEST'},
 point(0x1040a,[18.02,59.07],{label:'Synthetic rock'}),
 point(0x10402,[18.065,59.08],{depth_m:12.3}),
 point(0x10301,[18.075,59.045],{depth_m:3.4}),
 point(0x10802,[18.08,59.06],{label:'<img src=x onerror=alert(1)>'}),
 point(0x10802,[18.045,59.08],{label:'Maximum speed, 12 kn'}),
 point(0x10600,[18.035,59.03],{label:'Synthetic seabed text'})
];
const bbox=[18,59,18.1,59.1];
let buildState={search:true,overview:true};
let routeDetail=22, splitRoute=false, routeReads=[];
let speedFixture=false, speedDetailReads=0;
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');let value;
 if(url.pathname==='/api/build-status')value=buildState;
 else if(url.pathname==='/api/charts')value={default_chart:'test',charts:[{id:'test',title:'Synthetic chart',status:'supported',role:'base'}]};
 else if(url.pathname==='/api/metadata')value={initial_bbox:bbox,coverage_bbox:bbox,coverage_bounds:bbox,limitations:[],warnings:[]};
 else if(url.pathname==='/api/features'){
  const extra=url.searchParams.get('client')?.includes('-speed-');if(speedFixture&&extra)speedDetailReads++;
  const rows=speedFixture&&!extra?features.filter(f=>f.type!==0x1050e):features;
  const routeRequest=!url.searchParams.has('client'), box=url.searchParams.get('bbox')?.split(',').map(Number);
  if(routeRequest)routeReads.push(url.searchParams.get('chart'));
  const detail=splitRoute&&routeRequest&&box[2]-box[0]>.1?17:routeDetail;
  value={features:rows,warnings:[],chart_id:'test',chart_title:'Synthetic chart',stats:{features:rows.length,subdivisions:1,bytes_read:100,seconds:.01,effective_bits:speedFixture?(extra?23:22):routeRequest?detail:22}};
 }
 if(value){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));return}
 if(url.pathname==='/api/photos'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({chart_id:'test',photos:[{tile:'VTEST',image:0,label:'Synthetic harbour',coordinates:[18.075,59.09],perspective:false},{tile:'VTEST',image:1,label:'Synthetic harbour',coordinates:[18.0751,59.09],perspective:true}],in_view:2,total:2}));return}
 if(url.pathname==='/api/photo'){res.setHeader('Content-Type','image/png');res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=','base64'));return}
 if(url.pathname==='/api/terrain'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({available:0}));return}
 serveAsset(url.pathname,res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,channel:process.env.BLUECHART_BROWSER||'msedge'});
 try{
  const page=await browser.newPage({viewport:{width:1200,height:900},deviceScaleFactor:2,hasTouch:true});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>document.getElementById('status').textContent==='Chart loaded');
  await page.waitForFunction(()=>document.getElementById('build-status-text').textContent.includes('search index and overview'));
  buildState={search:false,overview:true};
  await page.waitForFunction(()=>document.getElementById('build-status-text').textContent==='Building overview…');
  buildState={search:false,overview:false};
  await page.waitForFunction(()=>document.getElementById('build-status').hidden);
  // Let initial ResizeObserver work settle before the first hit test.
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.waitForFunction(()=>document.getElementById('map-loading').hidden);
  const obstacleCheck=await page.evaluate(()=>{
   const start=[18.065,59.045],end=[18.09,59.045],bbox=ChartRouting.bounds(start,end);
   const land={kind:'polygon',type:0x10101,coords:[[18.075,59.044],[18.079,59.044],[18.079,59.046],[18.075,59.046]]};
   const result=ChartRouting.buildRoute([land],bbox,start,end,()=>document.createElement('canvas'));
   let blocked=false;try{ChartRouting.buildRoute([land],bbox,[18.077,59.045],end,()=>document.createElement('canvas'))}catch(e){blocked=/too close/.test(e.message)}
   return {distance:result.distance,direct:ChartRouting.distanceNm(start,end),vertices:result.coords.length,blocked};
  });
  assert(obstacleCheck.distance>obstacleCheck.direct&&obstacleCheck.vertices>4,'route must detour around land');
  assert(obstacleCheck.blocked,'a start point on land must be rejected');
  const narrowCheck=await page.evaluate(()=>{
   const bbox=[18,59.004,18.01,59.006],start=[18.002,59.005],end=[18.008,59.005];
   const land=[{kind:'polygon',type:0x10101,coords:[[18.004,59.003],[18.006,59.003],[18.006,59.00488],[18.004,59.00488]]},{kind:'polygon',type:0x10101,coords:[[18.004,59.00512],[18.006,59.00512],[18.006,59.007],[18.004,59.007]]}];
   const run=m=>{try{return !!ChartRouting.buildRoute(land,bbox,start,end,()=>document.createElement('canvas'),m)}catch(e){return false}};
   return {small:run(5),large:run(40)};
  });
  assert.equal(narrowCheck.small,true,'a narrow passage opens with a small margin and fine grid');
  assert.equal(narrowCheck.large,false,'a large margin still closes the same passage');
  await page.locator('#route-tab').click();
  await page.locator('#route-start').click();
  async function clickChart(point){const [x,y]=await page.evaluate(p=>screen(p),point);const rect=await page.locator('canvas').boundingBox();await page.mouse.click(rect.x+x,rect.y+y)}
  await clickChart([18.03,59.045]);
  await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('Start is too close'));
  assert.equal(await page.evaluate(()=>routePoints.length),0,'a blocked start is rejected immediately');
  await clickChart([18.065,59.045]);
  await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('Select a destination'));
  await clickChart([18.03,59.045]);
  await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('Destination is too close'));
  assert.equal(await page.evaluate(()=>routePoints.length),1,'a blocked destination leaves the start in place');
  await clickChart([18.09,59.045]);
  await page.waitForFunction(()=>!document.getElementById('route-distance').hidden,{timeout:10000});
  assert.match(await page.locator('#route-warning').innerText(),/Experimental/);
  assert.match(await page.locator('#route-depth').innerText(),/3\.4 m.*shallowest nearby sounding/);
  assert.match(await page.locator('#route-depth').innerText(),/not the minimum depth/);
  assert.match(await page.locator('#route-meta').innerText(),/margin 10 m/);
  await page.locator('#route-margin').selectOption('40');
  await page.waitForFunction(()=>document.getElementById('route-meta').textContent.includes('margin 40 m')&&!document.getElementById('route-meta').hidden);
  await page.locator('#route-margin').selectOption('10');
  await page.waitForFunction(()=>document.getElementById('route-meta').textContent.includes('margin 10 m')&&!document.getElementById('route-meta').hidden);
  if(process.env.ROUTE_SCREENSHOT)await page.screenshot({path:process.env.ROUTE_SCREENSHOT});
  await page.locator('#route-info-clear').click();assert.equal(await page.locator('#route-info').isHidden(),true);
  routeDetail=17;await page.locator('#route-start').click();await clickChart([18.065,59.045]);
  await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('detail is incomplete'));
  assert.equal(await page.evaluate(()=>routeResult),null,'insufficient detail must not produce a route');
  await page.locator('#route-start').click();routeDetail=22;
  splitRoute=true;routeReads=[];
  await page.evaluate(async()=>{routePoints=[[18.12,59.12],[18.45,59.12]];document.getElementById('route-clear').disabled=false;await calculateRoute()});
  assert.equal(await page.locator('#route-distance').isVisible(),true);
  assert.match(await page.locator('#route-meta').innerText(),/grid/);
  assert(routeReads.length>1,'long routes must recover detailed data from smaller areas');
  assert(routeReads.slice(1).every(id=>id==='test'),'all subdivisions must use the same chart');
  await page.locator('#route-clear').click();splitRoute=false;
  async function contextChart(point){const [x,y]=await page.evaluate(p=>screen(p),point);const rect=await page.locator('canvas').boundingBox();await page.mouse.click(rect.x+x,rect.y+y,{button:'right'});await page.locator('#route-context').waitFor()}
  await contextChart([18.09,59.045]);await page.locator('#context-end').click();
  await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('Select a start'));
  assert.equal(await page.evaluate(()=>routeReverse),true,'destination can be selected first');
  await contextChart([18.065,59.045]);await page.locator('#context-start').click();
  await page.waitForFunction(()=>!document.getElementById('route-distance').hidden);
  const ordered=await page.evaluate(()=>routePoints.map(p=>p[0]));
  assert(Math.abs(ordered[0]-18.065)<.0001&&Math.abs(ordered[1]-18.09)<.0001,'route points are ordered start to destination');
  await contextChart([18.07,59.04]);await page.locator('#context-start').click();
  await page.waitForFunction(()=>!document.getElementById('route-distance').hidden);
  assert(Math.abs((await page.evaluate(()=>routePoints[1][0]))-18.09)<.0001,'replacing start preserves destination');
  await contextChart([18.07,59.04]);await page.keyboard.press('Escape');assert.equal(await page.locator('#route-context').isHidden(),true);
  await page.locator('#route-clear').click();
  await page.locator('#view-3d').click();
  await contextChart([18.07,59.04]);await page.keyboard.press('Escape');
  const mapRect=await page.locator('canvas').boundingBox(),yawBefore=await page.evaluate(()=>yaw);
  await page.mouse.move(mapRect.x+mapRect.width/2,mapRect.y+mapRect.height/2);await page.mouse.down({button:'right'});await page.mouse.move(mapRect.x+mapRect.width/2+40,mapRect.y+mapRect.height/2,{steps:5});await page.mouse.up({button:'right'});
  assert.notEqual(await page.evaluate(()=>yaw),yawBefore,'right-drag in 3D still rotates');
  assert.equal(await page.locator('#route-context').isHidden(),true,'right-drag must not open the menu');
  await page.locator('#view-3d').click();
  await page.locator('#route-manual').click();
  await clickChart([18.06,59.04]);await clickChart([18.07,59.045]);await clickChart([18.08,59.04]);
  assert.equal(await page.locator('#route-distance').isVisible(),true);
  assert.equal(await page.locator('#route-hint').isVisible(),true);
  await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('No chart soundings found'));
  assert.equal(await page.evaluate(()=>routePoints.length),3);
  await clickChart([18.07,59.045]);assert.equal(await page.evaluate(()=>routePoints.length),3,'clicking a point must not add a duplicate');
  async function dragRoutePoint(index,to){
   const [from,target]=await page.evaluate(({index,to})=>[screen(routePoints[index]),screen(to)],{index,to}),rect=await page.locator('canvas').boundingBox();
   await page.mouse.move(rect.x+from[0],rect.y+from[1]);await page.mouse.down();await page.mouse.move(rect.x+target[0],rect.y+target[1],{steps:5});await page.mouse.up();
  }
  await dragRoutePoint(2,[18.08,59.045]);
  await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('3.4 m'));
  await dragRoutePoint(2,[18.08,59.04]);
  await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('No chart soundings found'));
  const before=await page.evaluate(()=>({center:[...center],point:[...routePoints[1]],distance:routeResult.distance}));
  await dragRoutePoint(1,[18.07,59.052]);
  const after=await page.evaluate(()=>({center:[...center],point:[...routePoints[1]],distance:routeResult.distance}));
  assert.deepEqual(after.center,before.center,'dragging a point must not pan the chart');
  assert(Math.abs(after.point[1]-59.052)<.0001&&after.distance>before.distance,'dragging updates the point and distance');
  await page.locator('#route-undo').click();assert.equal(await page.evaluate(()=>routePoints.length),2);
  await page.locator('#route-finish').click();assert.equal(await page.evaluate(()=>routePicking),false);
  await dragRoutePoint(0,[18.055,59.035]);assert(Math.abs((await page.evaluate(()=>routePoints[0][0]))-18.055)<.0001,'finished routes remain editable');
  await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('No chart soundings found'));
  assert.match(await page.locator('#route-warning').innerText(),/No hazard or depth check/);
  await page.locator('#route-clear').click();
  routeDetail=17;await page.locator('#route-manual').click();await clickChart([18.06,59.04]);await clickChart([18.08,59.04]);
  await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('soundings unavailable'));
  assert.match(await page.locator('#route-depth').innerText(),/depth unknown/);
  await page.locator('#route-clear').click();routeDetail=22;
  await page.locator('.photo-marker').first().waitFor();
  await page.locator('.photo-marker').first().click();
  await page.locator('#photo-image').waitFor({state:'visible'});
  assert.match(await page.locator('#photo-caption').innerText(),/Overhead.*1 of 2/);
  await page.locator('#photo-next').click();await page.locator('#photo-image').waitFor({state:'visible'});
  assert.match(await page.locator('#photo-caption').innerText(),/Perspective.*2 of 2/);
  await page.locator('#photo-zoom').click();assert.match(await page.locator('#photo-image').getAttribute('class'),/photo-zoomed/);
  await page.keyboard.press('Escape');assert.equal(await page.locator('#photo-dialog').isVisible(),false);
  await page.locator('#photos-tab').click();
  await page.locator('#show-photos').uncheck();assert.equal(await page.locator('.photo-marker').count(),0);
  await page.locator('#show-photos').check();await page.locator('.photo-marker').first().waitFor();
  const tip=page.locator('#tooltip');
  async function hover(coords){const [x,y]=await page.evaluate(p=>screen(p),coords);const box=await page.locator('canvas').boundingBox();await page.mouse.move(box.x+x,box.y+y);return tip.innerText()}
  assert.match(await hover([18.02,59.07]),/Dangerous rock\nSynthetic rock/);
  assert.match(await tip.innerText(),/Point · Type 0x1040a/);
  assert.match(await hover([18.065,59.08]),/Wreck\nDepth: 12.3 m/);
  assert.match(await hover([18.05,59.05]),/Submarine pipeline/);
  assert.match(await tip.innerText(),/Line · Type 0x10402/);
  const pipelinePosition=await tip.innerText();assert.match(pipelinePosition,/18.05000° E/,'line tooltip uses the selected segment, not the first vertex');
  assert.match(await hover([18.075,59.02]),/Restricted area/);
  await page.locator('#layers-tab').click();
  await page.locator('[data-layer="speedAreas"]').click();await page.locator('#speed-accept').click();
  assert.match(await hover([18.075,59.02]),/Speed limit area\nFARTBEGRÄNSNING,8 KNOP/);
  assert.match(await hover([18.02,59.015]),/Speed limit area\nMAX 7 KN 15\/5 - 31\/8/);
  assert.match(await hover([18.045,59.08]),/Speed limit text\nMaximum speed, 12 kn\nChart text at this location; area boundary not identified/);
  await page.locator('[data-layer="speedAreas"]').uncheck();
  assert.match(await hover([18.075,59.02]),/Restricted area/);
  await page.locator('[data-layer="experimentalSpeedAreas"]').click();await page.locator('#speed-accept').click();
  assert.match(await hover([18.08,59.071]),/Possible speed limit area\n8 kn\nInferred from chart text/);
  await page.locator('[data-layer="experimentalSpeedAreas"]').uncheck();
  assert.doesNotMatch(await hover([18.08,59.071]),/Possible speed limit area/);
  assert.match(await hover([18.08,59.06]),/Unknown point feature/);
  assert.equal(await tip.locator('img').count(),0,'chart labels are rendered as text');
  assert.match(await tip.innerText(),/Type 0x10802/);
  assert.match(await hover([18.035,59.03]),/Centered chart label/);
  await page.locator('[data-layer="symbols"]').uncheck();
  assert.doesNotMatch(await hover([18.02,59.07]),/Dangerous rock/,'hidden symbols cannot be selected');
  assert.doesNotMatch(await hover([18.075,59.02]),/Restricted area/,'hidden thematic areas cannot be selected');
  await page.locator('[data-layer="symbols"]').check();
  await hover([18.02,59.07]);
  await page.touchscreen.tap(...await page.evaluate(()=>{const [x,y]=screen([18.02,59.07]),r=document.getElementById('chart').getBoundingClientRect();return [r.left+x,r.top+y]}));
  assert.match(await tip.innerText(),/Dangerous rock/);
  // The same inspector and geographic coordinates must work in perspective.
  async function settled(action){const response=page.waitForResponse(r=>r.url().includes('/api/features')&&!new URL(r.url()).searchParams.has('prefetch')&&r.status()===200);await action();await (await response).finished();await page.waitForFunction(()=>document.getElementById('map-loading').hidden)}
  await settled(()=>page.locator('#view-3d').click());
  assert.equal(await page.locator('#view-3d').getAttribute('aria-pressed'),'true');
  for(const angle of [0,30,60]){
   await settled(()=>page.locator('#pitch').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))},String(angle)));
   assert.equal(await page.locator('#pitch-value').innerText(),`${angle}°`);
   assert.match(await hover([18.02,59.07]),/Dangerous rock\nSynthetic rock/);
   await page.evaluate(()=>draw());
   assert(await tip.isVisible(),'a background redraw at the same camera keeps the inspector open');
   assert.match(await tip.innerText(),/Dangerous rock\nSynthetic rock/);
   assert.match(await hover([18.05,59.05]),/Submarine pipeline/);
   assert.match(await tip.innerText(),/18.05000° E/);
   const roundtrip=await page.evaluate(()=>{
    const p=[width*.22,height*.2],q=screen(coord(...p));return Math.hypot(p[0]-q[0],p[1]-q[1]);
   });assert(roundtrip<1e-6,'cursor coordinates invert the perspective camera');
   const covered=await page.evaluate(()=>{
    const b=viewport();return [[0,0],[width,0],[width,height],[0,height]].every(p=>{const [x,y]=coord(...p);return x>=b[0]-1e-8&&x<=b[2]+1e-8&&y>=b[1]-1e-8&&y<=b[3]+1e-8});
   });assert(covered,'feature requests include all four corners of the tilted view');
  }
  // Keep the grabbed ground location under the pointer, including away from centre.
  const canvasBox=await page.locator('canvas').boundingBox();
  const grab=[canvasBox.width*.4,canvasBox.height*.3],delta=[65,40];
  const anchor=await page.evaluate(p=>coord(...p),grab);
  await settled(async()=>{await page.mouse.move(canvasBox.x+grab[0],canvasBox.y+grab[1]);await page.mouse.down();await page.mouse.move(canvasBox.x+grab[0]+delta[0],canvasBox.y+grab[1]+delta[1],{steps:5});await page.mouse.up()});
  const moved=await page.evaluate(p=>screen(p),anchor);
  assert(Math.hypot(moved[0]-grab[0]-delta[0],moved[1]-grab[1]-delta[1])<.01,'tilted drag is anchored to the chart plane');
  const zoomAnchor=await page.evaluate(()=>coord(width*.35,height*.6));
  const beforeZoom=await page.evaluate(p=>screen(p),zoomAnchor);
  await settled(()=>page.evaluate(p=>zoom(1.3,...p),beforeZoom));
  const afterZoom=await page.evaluate(p=>screen(p),zoomAnchor);
  assert(Math.hypot(afterZoom[0]-beforeZoom[0],afterZoom[1]-beforeZoom[1])<.01,'zoom stays under the cursor');
  await settled(()=>page.locator('#coverage').click());
  assert(await page.evaluate(()=>[[18,59],[18,59.1],[18.1,59.1],[18.1,59]].every(p=>{const [x,y]=screen(p);return x>=0&&x<=width&&y>=0&&y<=height})),'fit includes all corners at maximum tilt');
  await page.locator('[data-layer="symbols"]').uncheck();
  assert.doesNotMatch(await hover([18.02,59.07]),/Dangerous rock/);
  await page.locator('[data-layer="symbols"]').check();
  await page.touchscreen.tap(...await page.evaluate(()=>{const [x,y]=screen([18.02,59.07]),r=document.getElementById('chart').getBoundingClientRect();return [r.left+x,r.top+y]}));
  assert.match(await tip.innerText(),/Dangerous rock/,'touch picking works at maximum tilt');
  await page.locator('canvas').focus();
  await settled(()=>page.keyboard.press('ArrowRight'));
  await settled(()=>page.keyboard.press('Home'));
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.mouse.move(1,1);
  await page.screenshot({path:path.join(root,'artifacts','perspective-desktop-synthetic.png')});
  await settled(()=>page.locator('#view-3d').click());
  assert.equal(await page.locator('#view-tilt').isVisible(),false);
  await settled(()=>page.locator('#reset').click());
  const resized=page.waitForResponse(response=>response.url().includes('/api/features')&&!new URL(response.url()).searchParams.has('prefetch')&&response.status()===200);
  await page.setViewportSize({width:700,height:760});await (await resized).finished();
  await page.waitForFunction(()=>document.getElementById('map-loading').hidden);
  await hover([18.08,59.06]);
  const bounds=await tip.boundingBox(),map=await page.locator('#map').boundingBox();
  assert(bounds.x>=map.x&&bounds.x+bounds.width<=map.x+map.width+1);
  assert(bounds.y>=map.y&&bounds.y+bounds.height<=map.y+map.height+1);
  await hover([18.02,59.07]);
  await settled(()=>page.locator('#view-3d').click());
  await settled(()=>page.locator('#coverage').click());
  await hover([18.02,59.07]);
  await page.locator('#tooltip').evaluate(el=>el.hidden=true);
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.screenshot({path:path.join(root,'artifacts','feature-inspector-synthetic.png')});
  await settled(()=>page.setViewportSize({width:390,height:740}));
  const controls=await page.locator('.view-controls').boundingBox(),narrowMap=await page.locator('#map').boundingBox();
  assert(controls.x>=narrowMap.x&&controls.x+controls.width<=narrowMap.x+narrowMap.width,'perspective controls fit a narrow mobile map');
  await settled(()=>page.locator('#coverage').click());
  await settled(()=>page.locator('#view-3d').click());
  assert.equal(await page.locator('#view-3d').getAttribute('aria-pressed'),'false');
  speedFixture=true;
  const detailPage=await browser.newPage({viewport:{width:1200,height:900}});
  try{
   await detailPage.goto(`http://127.0.0.1:${server.address().port}/?chart=test&lon=18.02&lat=59.015&scale=62988&view=2d`);
   await detailPage.waitForFunction(()=>document.getElementById('status').textContent==='Chart loaded');
   assert.equal(await detailPage.evaluate(()=>speedAreas.some(f=>f.label==='MAX 7 KN 15/5 - 31/8')),false,'coarse main response omits the detailed area');
   let release;
   const delayed=new Promise(resolve=>{release=resolve});
   await detailPage.route('**/api/features?**',async route=>{
    if(new URL(route.request().url()).searchParams.get('client')?.endsWith('-speed-0'))await delayed;
    await route.continue();
   });
   try{
    await detailPage.locator('[data-layer="speedAreas"]').click();await detailPage.locator('#speed-accept').click();
    await detailPage.waitForFunction(()=>document.getElementById('status').textContent==='Reading speed details…');
    assert.equal(await detailPage.locator('#chart').getAttribute('aria-busy'),'false','base chart ready before extra speed layers');
    assert.equal(await detailPage.locator('#map-loading').isHidden(),true);
    assert(await detailPage.evaluate(()=>rendered&&rendered.canvas.width>0));
   }finally{release()}
   await detailPage.waitForFunction(()=>speedAreas.some(f=>f.label==='MAX 7 KN 15/5 - 31/8'));
   assert.equal(speedDetailReads,4,'all four bounded detail reads complete');
   assert.match(await detailPage.locator('#speed-here').innerText(),/MAX 7 KN 15\/5 - 31\/8/,'centre label remains visible when area edges are outside the viewport');
   const [x,y]=await detailPage.evaluate(()=>screen([18.02,59.015]));const box=await detailPage.locator('canvas').boundingBox();await detailPage.mouse.move(box.x+x,box.y+y);
   assert.match(await detailPage.locator('#tooltip').innerText(),/Speed limit area\nMAX 7 KN 15\/5 - 31\/8/);
   await detailPage.locator('[data-layer="speedAreas"]').uncheck();await detailPage.mouse.move(box.x+x+1,box.y+y);
   assert.equal(await detailPage.locator('#speed-here').isHidden(),true,'centre label hides with the layer');
   assert.doesNotMatch(await detailPage.locator('#tooltip').innerText(),/Speed limit area/);
  }finally{await detailPage.close();speedFixture=false}
  assert.deepEqual(errors,[]);
  console.log('Viewer browser checks passed: feature inspector, perspective 0–60°, picking, inverse coordinates, viewport, drag, cursor zoom, fit, layers and responsive layout');
 }finally{await browser.close();server.close()}
})().catch(error=>{console.error(error);server.close();process.exitCode=1});
