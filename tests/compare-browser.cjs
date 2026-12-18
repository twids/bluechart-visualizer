/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run,defaultFeatures}=require('./fixture.cjs');
const api=url=>{
 if(url.pathname!=='/api/features'||url.searchParams.get('chart')!=='b')return;
 const features=defaultFeatures.map(f=>f.kind==='polygon'?{...f,type:0x10101}:{...f,coords:[[18.07,59.05]],label:'Only on B',depth_m:18.9});
 return {chart_id:'b',chart_title:'Chart B',features,warnings:[],stats:{features:features.length,effective_bits:24,bytes_read:100,subdivisions:1,seconds:.02}};
};
run(async({page,requests,spot})=>{
 const el=id=>page.locator('#'+id);
 await el('tools-tab').click();await el('compare-start').click();
 await page.waitForFunction(()=>compare.id==='b');
 assert.equal(await el('compare-right').textContent(),'Chart B');
 const x0=await spot([18.03,59.05]),x1=await spot([18.07,59.05]);
 const rgb=xy=>page.evaluate(([x,y])=>{
  const c=document.querySelector('#chart'),b=c.getBoundingClientRect();
  return [...c.getContext('2d').getImageData(x-b.x,y-b.y+38,1,1).data].slice(0,3);
 },xy);
 const left=await rgb(x0),right=await rgb(x1);
 assert(left[0]<left[2]&&right[0]>right[2],'water left and land right');
 await page.mouse.move(...x1);
 assert.match(await el('tooltip').innerText(),/Only on B/);
 const n=requests.length;
 const slider=await el('compare-split').boundingBox();
 const start=slider.x+slider.width/2,y=slider.y+slider.height/2;
 await page.mouse.move(start,y);await page.mouse.down();
 await page.mouse.move(slider.x+slider.width*.83,y,{steps:5});await page.mouse.up();
 assert(+await el('compare-split').inputValue()>75);
 assert.deepEqual(await rgb(x1),left);
 await page.mouse.move(...x1);
 assert.doesNotMatch(await el('tooltip').innerText(),/Only on B/);
 assert.equal(requests.slice(n).filter(u=>u.pathname==='/api/features').length,0,'divider has no network cost');
 await el('zoom-in').click();
 await page.waitForFunction(()=>compare.id==='b'&&document.getElementById('chart').getAttribute('aria-busy')==='false');
 const charts=requests.filter(u=>u.pathname==='/api/features').slice(-2);
 assert.equal(charts[0].searchParams.get('bbox'),charts[1].searchParams.get('bbox'));
 await el('view-3d').click();assert(await el('compare-overlay').isHidden());
 assert.equal(await el('compare-start').getAttribute('aria-pressed'),'false');
 console.log('Chart comparison passed: registered split, drag, picking, zoom sync and teardown');
},{api}).catch(e=>{console.error(e);process.exitCode=1});
