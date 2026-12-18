/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run,defaultFeatures}=require('./fixture.cjs');
const api=url=>{
 if(url.pathname!=='/api/terrain')return;
 const bounds=url.searchParams.get('bbox').split(',').map(Number);
 const [west,,east]=bounds,size=+url.searchParams.get('size'),elevations_m=[];
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
  const lon=west+(east-west)*i/(size-1);
  elevations_m.push(Math.abs(lon-18.05)<.0025?null:lon<18.05?-8:-16);
 }
 return {bounds,width:size,height:size,elevations_m,available:elevations_m.filter(Number.isFinite).length,
  chart_id:url.searchParams.get('chart'),source_spacing_m:[18,19]};
};
run(async({page,click,requests})=>{
 const el=id=>page.locator('#'+id);
 await el('route-tab').click();await el('route-manual').click();
 await click([18.03,59.05]);await click([18.07,59.05]);await el('route-finish').click();
 await el('route-profile').click();
 await page.waitForFunction(()=>document.querySelector('#profile-status').textContent.includes('model grid'));
 assert.equal(await page.locator('.profile-line').count(),3,'missing data and charted land must both split the model');
 assert.match(await el('profile-status').textContent(),/1 nearby sounding ·/);
 assert.equal(await page.locator('.profile-dot').count(),1,'one sounding, no line between duplicate observations');
 assert.match(await el('profile-model').textContent(),/8\.0 m/);
 await el('profile-cursor').fill('250');
 assert.match(await el('profile-model').textContent(),/No model/,'negative heights under an island are not depths');
 await el('profile-cursor').fill('500');
 assert.match(await el('profile-model').textContent(),/No model/);
 assert.match(await el('profile-sounding').textContent(),/4\.7 m.*0 m off route/);
 await el('profile-cursor').press('End');
 assert.match(await el('profile-model').textContent(),/16\.0 m/);
 assert.match(await el('profile-sounding').textContent(),/No sounding/);
 const n=requests.filter(u=>u.pathname==='/api/terrain').length;
 assert(n>0&&n<=20);
 await el('profile-locate').click();
 await page.waitForFunction(()=>Math.abs(center[0]-18.07)<.00025);
 await el('profile-close').click();await el('route-profile').click();
 assert.equal(requests.filter(u=>u.pathname==='/api/terrain').length,n);
 await el('language').click();
 assert.match(await el('profile-title').textContent(),/Djupprofil/);
 await page.setViewportSize({width:390,height:844});
 assert((await el('profile').boundingBox()).width<390);
 await page.keyboard.press('Escape');
 assert(await el('profile').isHidden());
 assert(await el('profile-target').isHidden());
 console.log('Depth profile passed: gaps, duplicate observations, keyboard cursor, focus and grid reuse');
},{api,features:[...defaultFeatures,{...defaultFeatures[2],tile:'OTHER'},
 {kind:'polygon',type:0x10101,tile:'ROCK',coords:[[18.039,59.049],[18.041,59.049],[18.041,59.051],[18.039,59.051]]}
]}).catch(e=>{console.error(e);process.exitCode=1});
