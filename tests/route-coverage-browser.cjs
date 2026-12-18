/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run,defaultFeatures}=require('./fixture.cjs');
// Each endpoint may be covered by one chart even if neither chart covers
// the whole route. A feature list for a clipped box still looks plausible.
let forceEdge=false;
const api=url=>{
 const p=url.searchParams;
 if(url.pathname!=='/api/features'||p.has('client'))return;
 const [west,,east]=p.get('bbox').split(',').map(Number);
 const id=west>18.05?'b':'a';
 return {chart_id:id,chart_title:'Chart '+id,features:defaultFeatures,warnings:[],
   stats:{features:defaultFeatures.length,effective_bits:24},
   coverage_clipped:forceEdge||(west<18.05&&east>18.05)};
};
run(async({page,requests,ready,click})=>{
 const el=id=>page.locator('#'+id);
 await el('route-tab').click();await el('route-start').click();
 forceEdge=true;
 await click([18.033,59.045]);
 await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('beyond chart coverage'));
 assert.equal(await page.evaluate(()=>routePoints.length),0);
 forceEdge=false;
 await click([18.033,59.045]);await page.waitForFunction(()=>routePicking&&routePoints.length===1);
 await click([18.072,59.055]);
 await page.waitForFunction(()=>document.getElementById('route-status').textContent.includes('No single chart'));
 assert.equal(await page.evaluate(()=>routeResult),null);
 // A manual line remains editable. Even when the detailed read fails,
 // switching back to Auto should use the visible base for the DEM profile.
 await el('route-manual').click();
 await click([18.033,59.045]);await click([18.072,59.055]);await el('route-finish').click();
 for(const id of ['b','auto']){
  await el('layers-tab').click();await el('chart-select').selectOption(id);
  await page.waitForFunction(()=>!document.getElementById('place-query').disabled);await ready();
  await el('route-tab').click();
 }
 await page.waitForFunction(()=>document.getElementById('route-depth').textContent.includes('unavailable'));
 await el('route-profile').click();
 await page.waitForFunction(()=>document.getElementById('profile-status').textContent.includes('unavailable'));
 assert(requests.some(r=>r.pathname==='/api/terrain'&&r.searchParams.get('chart')==='a'));
 assert.equal(await page.evaluate(()=>routePoints.length),2);
 console.log('Route checks passed for clipped endpoint, adjacent charts and manual profile fallback');
},{api}).catch(e=>{console.error(e);process.exitCode=1});
