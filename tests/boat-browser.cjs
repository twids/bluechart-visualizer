/* SPDX-License-Identifier: GPL-3.0-only */
// Use an isolated browser context with synthetic coordinates and chart data.
'use strict';
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
const api=url=>{
 if(url.pathname!=='/api/terrain')return;
 const size=+url.searchParams.get('size'),bounds=url.searchParams.get('bbox').split(',').map(Number);
 return {chart_id:'a',width:size,height:size,bounds,elevations_m:Array(size*size).fill(-10),available:size*size};
};
run(async({page,ready,requests,click})=>{
 const el=id=>page.locator('#'+id);
 const tap=id=>el(id).tap();
 const pressed=id=>el(id).getAttribute('aria-pressed');
 const cdp=await page.context().newCDPSession(page);
 const move=(longitude,heading,speed=3.55,accuracy=4)=>cdp.send('Emulation.setGeolocationOverride',
   {longitude,latitude:59.05,accuracy,heading,speed});
 const watch=async (lon,degrees)=>page.waitForFunction(([x,a])=>boat.locked&&
   Math.abs(center[0]-x)<1e-8&&Math.abs(ChartBoat.turn(yaw,a*Math.PI/180))<1e-6&&canvas.dataset.quality==='full',[lon,degrees]);
 const layout=async()=>{
  const geometry=await page.evaluate(()=>{
    const rect=id=>document.getElementById(id).getBoundingClientRect();
    const [panel,map,boatBox,locate]=['boat-panel','chart','location-marker','locate'].map(rect);
    const overlap=(a,b)=>a.top<b.bottom&&b.top<a.bottom&&a.left<b.right&&b.left<a.right;
    return {
     inside:panel.top>=map.top&&panel.left>=map.left&&panel.right<=map.right+1&&panel.bottom<=map.bottom+1,
     overBoat:overlap(panel,boatBox),overButton:overlap(panel,locate),
     overflow:[...document.querySelectorAll('#boat-panel,#boat-panel button,#boat-readings strong')].filter(el=>el.clientWidth+1<el.scrollWidth).map(el=>el.id)
    };
  });
  assert.deepEqual(geometry,{inside:true,overBoat:false,overButton:false,overflow:[]});
 };
 const originalUrl=page.url();
 const mapReads=()=>requests.filter(url=>url.pathname==='/api/features'&&!url.searchParams.has('prefetch')).length;
 assert.equal(await pressed('locate'),'false');
 assert(await el('boat-panel').isHidden());
 await page.context().grantPermissions(['geolocation']);
 await move(18.05,72);
 await tap('language');
 await tap('locate');await watch(18.05,0);await ready();
 assert.equal(await el('boat-speed').innerText(),'6,9 kn');
 assert.equal(await el('boat-course').innerText(),'072°');
 assert.equal(await el('boat-accuracy').innerText(),'±4 m');
 assert.equal(await pressed('boat-follow'),'true');
 assert.equal(await pressed('boat-north'),'true');
 const arrow=()=>el('location-marker').evaluate(marker=>parseFloat(marker.style.getPropertyValue('--course')));
 assert(Math.abs(await arrow()-72)<.01);
 await layout();
 await tap('boat-course-up');await watch(18.05,72);await ready();
 assert(Math.abs(await arrow())<.01);
 assert.equal(await el('bearing').innerText(),'72°');
 const before=mapReads();
 await move(18.05010,72);await watch(18.05010,72);
 assert.equal(mapReads(),before,'a 2 px move should not issue a new chart read');
 await move(18.05090,72);await watch(18.05090,72);
 await page.waitForFunction(()=>Math.abs(chartRead.center[0]-18.05090)<1e-8);
 await ready();
 assert.equal(mapReads(),before+1,'read the final viewport even when the phone stops moving');
 await move(18.052,359);await watch(18.052,359);
 await move(18.0521,1);await watch(18.0521,1);
 await tap('zoom-in');await ready();
 await watch(18.0521,1);
 assert.equal(await page.evaluate(()=>scale),30000);
 const reads=mapReads();
 await page.evaluate(()=>{
  for(let i=0;i<6;i++)canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-5,clientX:50,clientY:180}));
 });
 await ready();await watch(18.0521,1);
 assert.equal(mapReads(),reads+1,'wheel input stays coalesced while following');
 const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
 const pair=gap=>[{x:190-gap,y:350,id:11},{x:190+gap,y:350,id:12}];
 await touch('touchStart',pair(35));await touch('touchMove',pair(48));await touch('touchEnd',[]);
 await ready();await watch(18.0521,1);
 assert((await page.evaluate(()=>scale))>35000,'pinch zoom while following');
 await touch('touchStart',[{x:180,y:290,id:1}]);
 await touch('touchMove',[{x:230,y:312,id:1}]);
 // Let the finger settle. A zero-duration fling suppresses the next tap
 // in Chromium even though it sends pointerdown and pointerup.
 await page.waitForTimeout(120);
 await touch('touchEnd',[]);
 await ready();
 assert.equal(await pressed('boat-follow'),'false');
 assert.equal(await el('boat-follow').innerText(),'Följ båten');
 const parked=await page.evaluate(()=>[...center]);
 await move(18.0523,65);
 await page.waitForFunction(()=>document.getElementById('boat-course').textContent==='065°');
 await page.waitForTimeout(260);
 assert.deepEqual(await page.evaluate(()=>center),parked,'panning pauses the camera but retains updates');
 await tap('boat-follow');await watch(18.0523,65);
 await tap('north');await watch(18.0523,0);
 assert.equal(await pressed('boat-north'),'true');
 await tap('view-3d');
 await page.waitForFunction(()=>terrainLayer.visible&&document.getElementById('terrain-status').getAttribute('aria-busy')==='false');
 assert(await arrow()>65,'arrow uses the pitched camera projection');
 await tap('boat-course-up');await watch(18.0523,65);await ready();
 await tap('view-2d');await watch(18.0523,65);
 await move(18.05235,0,0);
 await page.waitForFunction(()=>document.getElementById('boat-speed').textContent==='0,0 kn');
 assert.equal(await el('boat-course').innerText(),'—');
 assert.equal(await el('location-marker').getAttribute('data-moving'),'false');
 assert.match(await el('location-status').innerText(),/Kursen/);
 await page.waitForFunction(()=>canvas.dataset.quality==='full');
 for(const [width,height] of [[320,568],[390,844],[844,390],[1440,940]]){
  await page.setViewportSize({width,height});await page.waitForTimeout(140);await ready();await layout();
 }
 await tap('language');
 assert.match(await el('location-status').innerText(),/reliable course/);
 assert.equal(await el('boat-speed').innerText(),'0.0 kn');
 assert.equal(page.url(),originalUrl,'tracking must not copy live coordinates into the share URL');
 await move(18.08,115,3,200);
 await page.waitForFunction(()=>document.getElementById('boat-panel').dataset.signal==='weak');
 assert(await el('location-marker').isHidden());
 await move(18.4,115);
 await page.waitForFunction(()=>document.getElementById('boat-panel').dataset.signal==='outside');
 assert((await page.evaluate(()=>center[0]))<18.1,'keep the chart visible outside its bounds');
 await move(18.045,123);await watch(18.045,123);await ready();
 await el('location-stop').click();
 assert(await el('boat-panel').isHidden());assert(await el('location-marker').isHidden());
 assert.equal(await pressed('locate'),'false');
 await page.setViewportSize({width:1400,height:910});
 await page.waitForTimeout(140);await ready();
 assert.equal(page.url(),originalUrl,'a resize after stopping must not share the last position');
 // Deliver permission errors, old fixes and late callbacks deterministically.
 await page.evaluate(()=>{
  window.watches=[];window.cleared=[];
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:{
   watchPosition(ok,fail,options){watches.push({ok,fail,options});return watches.length-1},
   clearWatch(id){cleared.push(id)}
  }});
  window.sample=(longitude,age=0)=>({coords:{longitude,latitude:59.05,accuracy:3,speed:2.45,heading:32},timestamp:Date.now()-age});
 });
 await el('locate').click();
 assert.match(await el('location-status').innerText(),/Finding/);
 await page.evaluate(()=>watches[0].fail({code:1}));
 assert.match(await el('location-status').innerText(),/denied/);
 assert.equal(await pressed('locate'),'false');
 assert.deepEqual(await page.evaluate(()=>cleared),[0]);
 await el('locate').click();
 await page.evaluate(()=>watches[0].ok(sample(18.001)));
 assert(await el('location-marker').isHidden(),'a stale watch cannot move the map');
 await page.evaluate(()=>watches[1].ok(sample(18.03,ChartBoat.MAX_AGE-750)));
 await watch(18.03,0);
 await page.waitForFunction(()=>document.getElementById('location-status').textContent.includes('out of date'));
 assert(await el('location-marker').isHidden());
 assert.equal(await el('boat-course').innerText(),'—');
 await page.evaluate(()=>watches[1].fail({code:3}));
 assert.match(await el('location-status').innerText(),/timed out/);
 await page.evaluate(()=>{
  window.noMotionFields=(lon,age)=>{
   const pos=sample(lon,age);
   pos.coords.heading=pos.coords.speed=null;
   return pos;
  };
  watches[1].ok(noMotionFields(18.038,7000));
  watches[1].fail({code:2});
  watches[1].ok(noMotionFields(18.0382,5000));
 });
 assert.equal(await el('boat-course').innerText(),'—','an older fix cannot bridge a signal loss');
 await page.evaluate(()=>{
  watches[1].ok(noMotionFields(18.039,1500));
  watches[1].fail({code:2});
 });
 assert(await el('location-marker').isHidden(),'even brief signal loss must hide the marker');
 assert.equal(await el('boat-speed').innerText(),'—');
 await page.evaluate(()=>watches[1].ok(noMotionFields(18.0392,0)));
 await watch(18.0392,0);
 assert.equal(await el('boat-course').innerText(),'≈090°');
 assert.match(await el('boat-speed').innerText(),/^≈[0-9.]+ kn$/);
 await page.evaluate(()=>watches[1].ok(sample(18.04)));
 await watch(18.04,0);
 await page.evaluate(()=>{
  Object.defineProperty(document,'hidden',{value:true,configurable:true});
  document.dispatchEvent(new Event('visibilitychange'));
 });
 assert.deepEqual(await page.evaluate(()=>cleared),[0,1]);
 assert(await el('location-marker').isHidden());
 await page.evaluate(()=>{
  delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
  watches[1].ok(sample(18.01));watches[2].ok(sample(18.041));
 });
 await watch(18.041,0);
 assert(await page.evaluate(()=>watches.every(w=>w.options.enableHighAccuracy)));
 await el('reset').click();await ready();
 assert.equal(await pressed('boat-follow'),'false');
 await el('locate').click();
 assert.deepEqual(await page.evaluate(()=>cleared),[0,1,2]);
 assert(await el('boat-panel').isHidden());
 // A route preview always takes over from live location.
 await el('route-tab').click();await el('route-manual').click();
 await click([18.031,59.044]);await click([18.05,59.056]);
 await el('route-finish').click();
 await el('locate').click();
 await page.evaluate(()=>watches[3].ok(sample(18.039)));
 await watch(18.039,0);
 if(await el('route-fly').isHidden())await el('route-collapse').click();
 await el('route-fly').click();
 await el('flight-marker').waitFor();
 assert.deepEqual(await page.evaluate(()=>cleared),[0,1,2,3]);
 assert(await el('location-marker').isHidden());
 assert(await el('boat-panel').isHidden());
 await el('flight-stop').click();
 await ready();
 assert.notEqual(new URL(page.url()).searchParams.get('lon'),'18.039');
 console.log('Boat follow passed: phone permissions, speed, course, orientation, pinch, manual pan, 3D, privacy, stale fixes and recovery');
},{api,hasTouch:true,viewport:{width:390,height:844}}).catch(error=>{console.error(error);process.exitCode=1});
