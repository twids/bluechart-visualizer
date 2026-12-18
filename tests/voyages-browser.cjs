/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Exercise the real browser XML parser and origin storage with synthetic data.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.BLUECHART_BROWSER||'msedge'});
 try{
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const origin='http://voyages.test/';
  await page.route('**/*',route=>{
   if(route.request().url()===origin)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Routes</title>'});
   errors.push('Unexpected request: '+route.request().url());
   return route.abort();
  });
  await page.goto(origin);
  async function loadScripts(){
   for(const name of ['routing','voyages'])await page.addScriptTag({path:path.resolve(__dirname,'../web',name+'.js')});
  }
  await loadScripts();
  const read=text=>page.evaluate(input=>{
   try{return ChartVoyages.fromGPX(input)}catch(e){return {error:e.code}}
  },text);
  const roundTrip=route=>page.evaluate(input=>ChartVoyages.fromGPX(ChartVoyages.toGPX(input)),route);
  const route={name:'Öresund & "Göteborg" <väst> ⚓',coords:[[-180,-85],[180,85],[1.234567890123456e-10,-2e-7],[18.123456789123,59.123456789123]]};
  assert.deepEqual(await roundTrip(route),[route]);
  const routeBody='<rtept lon="18" lat="59"/><rtept lon="19" lat="60"/>';
  const pair=[[18,59],[19,60]];
  const routeXML='<rte><name>Test</name>'+routeBody+'</rte>';
  const trackXML='<trk><name>Ö</name>'+
   '<trkseg><trkpt lon="11" lat="52"/><trkpt lon="13" lat="53"/></trkseg>'+
   '<trkseg><trkpt lon="15" lat="54"/><trkpt lon="17" lat="55"/></trkseg></trk>';
  assert.deepEqual(await read('<gpx>'+routeXML+'<rte>'+routeBody+'</rte>'+trackXML+'</gpx>'),
   [{name:'Test',coords:pair},{name:'',coords:pair}]);
  assert.deepEqual(await read('<gpx xmlns="http://www.topografix.com/GPX/1/0" version="1.0">'+trackXML+'</gpx>'),
   [{name:'Ö (1)',coords:[[11,52],[13,53]]},{name:'Ö (2)',coords:[[15,54],[17,55]]}]);
  assert.deepEqual(await read('<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:rte>'+
   '<g:name><![CDATA[<img src=x>]]></g:name><g:rtept lon="18" lat="59"/><g:rtept lon="19" lat="60"/></g:rte></g:gpx>'),
   [{name:'<img src=x>',coords:pair}]);
  for(const xml of ['not XML','<gpx>', '<other>'+routeXML+'</other>','<gpx xmlns="urn:other">'+routeXML+'</gpx>',
   '<gpx version="2.0">'+routeXML+'</gpx>','<!DOCTYPE gpx SYSTEM "https://invalid.test/test.dtd"><gpx>'+routeXML+'</gpx>',
   '<!DOCTYPE gpx [<!ENTITY x "test">]><gpx>'+routeXML+'</gpx>',
   '<?xml-stylesheet href="https://invalid.test/sheet"?><gpx>'+routeXML+'</gpx>',
   '<gpx><rte><name><b>x</b></name>'+routeBody+'</rte></gpx>',
   '<gpx><rte>'+routeBody+'<rtept xmlns="foreign" lat="1" lon="2"/></rte></gpx>']){
   assert.deepEqual(await read(xml),{error:'invalidGPX'},xml);
  }
  for(const xml of ['<gpx/>','<gpx><wpt lon="0" lat="0"/></gpx>','<gpx><rte><rtept lon="1" lat="2"/></rte></gpx>']){
   assert.deepEqual(await read(xml),{error:'noRoutes'},xml);
  }
  for(const attributes of ['lon="1"','lat="1" lon=""','lat="0" lon=" 0"','lat=" " lon="1"',
   'lat="0" lon="NaN"','lat="1e3" lon="1"','lat="1" lon="0x1"','lat="85.01" lon="1"','lat="0" lon="-181"',
   'lat="0" lon="180.0000000000000000001"','lat="-85.000000000000000001" lon="1"']){
   const xml='<gpx><rte>'+routeBody+'<rtept '+attributes+'/>'+routeBody+'</rte></gpx>';
   assert.deepEqual(await read(xml),{error:'invalidPoint'},attributes);
  }
  const max=await page.evaluate(()=>ChartVoyages.MAX_POINTS);
  assert.equal(max,2000);
  const coords=Array.from({length:max},(_,i)=>[18+i/100000,59+i/100000]);
  assert.deepEqual(await roundTrip({name:'Full',coords}),[{name:'Full',coords}]);
  const segment=points=>'<trkseg>'+points.map(([lon,lat])=>`<trkpt lon="${lon}" lat="${lat}"/>`).join('')+'</trkseg>';
  const a=coords.slice(0,1000),b=coords.slice(1000);
  const track=tail=>'<gpx><trk>'+segment(a)+segment(tail)+'</trk></gpx>';
  assert.deepEqual(await read(track(b)),[{name:'',coords:a},{name:'',coords:b}]);
  assert.deepEqual(await read(track([...b,[0,0]])),{error:'tooManyPoints'});
  const saved=await page.evaluate(input=>ChartVoyages.library().save({...input,chart:'test',knots:10}),route);
  await page.reload();
  await loadScripts();
  assert.deepEqual(await page.evaluate(()=>ChartVoyages.library().list()),[saved]);
  assert.deepEqual(errors,[]);
  console.log('Browser GPX routes, segment boundaries, point limits and persisted library passed');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
