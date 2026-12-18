/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
const title='Synthetic shoal';
const alt={label:title,chart_title:'Chart B',chart_id:'b',coordinates:[18.058,59.0505],photos:[
 {tile:'VTEST',label:'Harbour',coordinates:[18.058,59.0505],perspective:false,image:2}
]};
const group={label:title,chart_title:'Chart A',chart_id:'a',coordinates:[18.057,59.05],match_count:2,alternatives:[alt]};
run(async({page,requests,ready,click})=>{
 const el=id=>page.locator('#'+id),input=el('place-query');
 await input.fill('59,05; 18,06');await input.press('Enter');
 await el('place-card').waitFor();
 assert.equal(await el('place-coordinates').innerText(),'59.05000° N, 18.06000° E');
 assert.equal(requests.filter(r=>r.pathname==='/api/search').length,0);
 await el('place-save').click();await el('pin-name').fill('Pin <b>literal</b>');await el('pin-note').fill('My local note');
 await el('pin-save').click();await el('saved-places').locator('li').waitFor();
 assert.match(await el('selected-name').innerText(),/Pin <b>literal<\/b>/);
 assert.equal(await el('selected-name').locator('b').count(),0);
 await el('place-save').click();await el('pin-note').fill('Changed');
 await el('pin-save').click();assert.equal(await el('saved-places').locator('li').count(),1);
 await el('close-place').click();await page.reload();await ready();
 await el('places-tab').click();await el('saved-places').locator('button').first().click();
 assert.equal(await el('place-note').innerText(),'Changed');
 await el('close-place').click();await el('pin-add').click();await click([18.056,59.052]);
 await el('pin-form').waitFor();await el('pin-name').fill('Another pin');await el('pin-save').click();
 assert.equal(await el('saved-places').locator('li').count(),2);
 assert.equal(await el('pin-markers').locator('.pin').count(),2);
 await el('close-place').click();await el('show-pins').uncheck();
 assert.equal(await el('pin-markers').isHidden(),true);
 await el('saved-places').locator('.remove').first().click();await page.locator('#remove-pin button[value=remove]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#saved-places li').length===1);
 await el('clear-history').click();assert.equal(await el('recent-places').locator('li').count(),0);
 await input.fill('Shoal');await input.press('Enter');await el('full-search-results').locator('summary').click();
 assert.match(await el('full-search-results').innerText(),/2 nearby hits/);
 await el('full-search-results').locator('details button').first().click();
 assert.equal(await el('place-source').innerText(),'Chart B');
 assert.equal(await el('place-coordinates').innerText(),'59.05050° N, 18.05800° E');
 const photo=page.waitForRequest(r=>r.url().includes('/api/photo?'));
 await el('place-photos').click();assert.equal(new URL((await photo).url()).searchParams.get('chart'),'b');
 await page.keyboard.press('Escape');
 await el('search-clear').click();await el('panel-layers').waitFor();
 await page.setViewportSize({width:390,height:815});
 await input.fill('59° 3′ N 18° 3′ Ö');await input.press('Enter');
 await el('place-card').waitFor();
 assert.match(await el('place-coordinates').innerText(),/18.05000° E/);
 await el('place-save').click();await el('pin-name').waitFor();await el('pin-cancel').click();
 assert(await el('panel-places').isVisible());
 console.log('Place checks passed: local coordinates, favourite, note, deletion, history and grouped photo source');
},{api:url=>url.pathname==='/api/search'?{results:[group],warnings:[]}:null}).catch(e=>{console.error(e);process.exitCode=1});
