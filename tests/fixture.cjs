/* SPDX-License-Identifier: GPL-3.0-only */
// All requests, including navigation, are handled in memory. No real chart.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {assetFor}=require('./assets.cjs');
const box=[18,59,18.1,59.1];
const charts=['a','b'].map(id=>({id,title:'Chart '+id.toUpperCase(),role:'base',status:'supported'}));
const defaultFeatures=[
 {kind:'polygon',type:0x10101,coords:[[18,59],[18.025,59],[18.025,59.1],[18,59.1]],tile:'MTEST'},
 {kind:'polygon',type:0x10302,coords:[[18.025,59],[18.1,59],[18.1,59.1],[18.025,59.1]],tile:'MTEST'},
 {kind:'point',type:0x10301,coords:[[18.05,59.05]],depth_m:4.7,tile:'MTEST'}
];
async function run(test,{query='',viewport={width:1380,height:910},api=()=>null,features=defaultFeatures,hasTouch=false,deviceScaleFactor=1}={}){
 const browser=await chromium.launch({channel:process.env.BLUECHART_BROWSER||'msedge',args:['--enable-unsafe-swiftshader']});
 const errors=[];
 try{
  const page=await browser.newPage({viewport,hasTouch,deviceScaleFactor,serviceWorkers:'block'});
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  const requests=[];
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url()),p=url.searchParams;
   if(url.origin!=='http://127.0.0.1:8081')return route.abort();
   const asset=assetFor(url.pathname);
   if(asset)return route.fulfill({path:asset.file,contentType:asset.type});
   if(!url.pathname.startsWith('/api/'))return route.fulfill({status:404});
   requests.push(url);
   const id=p.get('chart')==='b'?'b':'a',chart={chart_id:id,chart_title:'Chart '+id.toUpperCase()};
   const answer=await api(url,route);
   if(answer===true)return;
   const defaults={
    '/api/charts':{default_chart:'a',charts},
    '/api/build-status':{search:false,overview:false},
    '/api/metadata':{initial_bbox:box,coverage_bbox:box,coverage_bounds:box,limitations:[],warnings:[]},
    '/api/features':{...chart,features,warnings:[],stats:{features:features.length,subdivisions:1,bytes_read:1024,seconds:.02,effective_bits:24}},
    '/api/photos':{...chart,photos:[],in_view:0,total:0},
    '/api/search':{results:[],warnings:[]},
    '/api/terrain':{...chart,available:0}
   };
   const value=answer||defaults[url.pathname];
   if(!value)return route.fulfill({status:404});
   return route.fulfill({json:value});
  });
  const ready=async()=>page.waitForFunction(()=>document.querySelector('#chart').getAttribute('aria-busy')==='false'&&document.querySelector('#active-chart').textContent.length>0);
  await page.goto('http://127.0.0.1:8081/'+query);
  await ready();
  const spot=async p=>{
   const [x,y]=await page.evaluate(p=>screen(p),p),b=await page.locator('#chart').boundingBox();
   return [x+b.x,y+b.y];
  };
  await test({page,requests,ready,spot,click:async p=>page.mouse.click(...await spot(p))});
  assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
module.exports={run,defaultFeatures,charts,box};
