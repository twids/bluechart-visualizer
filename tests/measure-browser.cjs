/* SPDX-License-Identifier: GPL-3.0-only */
const assert=require('node:assert/strict');
const {run}=require('./fixture.cjs');
const a=[18.04,59.045],b=[18.06,59.045],c=[18.06,59.055];

async function desktop({page,click,spot}){
  const el=id=>page.locator('#'+id),reading=()=>el('measure-text').innerText();
  const route=()=>page.evaluate(()=>routePoints);
  await el('route-tab').click();
  await el('route-manual').click();
  await click(a);
  await click([18.075,59.055]);
  const planned=await route();
  assert.equal(planned.length,2);
  await el('tools-tab').click();
  await el('measure-start').click();
  assert.equal(await el('measure-start').getAttribute('aria-pressed'),'true');
  assert.equal(await reading(),'Choose a start point.');
  assert(await el('measure-undo').isDisabled());
  assert(await el('measure-finish').isDisabled());
  // Start directly on top of a route handle. It must remain untouched.
  await click(a);
  await click(a);
  assert.equal(await reading(),'Choose the next point.');
  await page.mouse.move(...await spot(b));
  assert(await el('measure-preview').isVisible());
  assert.match(await el('measure-preview').textContent(),/NM .*090°T/);
  assert.equal(await reading(),'Choose the next point.');
  await click(b);
  assert(await el('measure-preview').isHidden());
  const first=await reading();
  assert.match(first,/^0\.6\d NM \(11\d\d m\) · 090°T$/);
  await click(c);
  const both=await reading();
  const lengths=both.match(/^Total ([\d.]+) NM \((\d+) m\) · Last leg ([\d.]+) NM \((\d+) m\) · 000°T$/);
  assert(lengths,both);
  assert(Math.abs(Number(lengths[2])-Number(lengths[4])-Number(first.match(/(\d+) m/)[1]))<=1);
  assert(Math.abs(Number(lengths[1])*1852-Number(lengths[2]))<=10);
  assert.equal(await el('measure-summary').innerText(),both);
  assert.deepEqual(await route(),planned);
  const marker=()=>el('chart').evaluate((canvas,point)=>{
    const [x,y]=screen(point),rect=canvas.getBoundingClientRect();
    return [...canvas.getContext('2d').getImageData(x*canvas.width/rect.width,y*canvas.height/rect.height,1,1).data];
  },c);
  const endpoint=await marker();
  assert(endpoint[0]>endpoint[1]&&endpoint[2]>endpoint[1],'the measurement ends in a purple marker');

  await el('measure-finish').click();
  assert.equal(await el('measure-start').getAttribute('aria-pressed'),'false');
  assert.equal(await el('measure-finish').innerText(),'Continue');
  assert(await el('measure-undo').isHidden());
  await click([18.08,59.035]);
  assert.equal(await reading(),both);
  assert.deepEqual(await marker(),endpoint);
  assert.deepEqual(await route(),planned);
  await el('language').click();
  assert.doesNotMatch(await reading(),/Last leg/);
  assert.match(await reading(),/\d,\d\d NM/);
  await el('language').click();
  await el('measure-finish').click();
  await el('measure-undo').click();
  assert.equal(await reading(),first);
  await el('measure-finish').click();
  await el('measure-start').click();
  assert.equal(await reading(),'Choose a start point.');
  await click(c);
  await el('measure-undo').click();
  assert(await el('measure-undo').isDisabled());
  await el('measure-clear').click();
  assert(await el('measure-bar').isHidden());
  assert(await el('measure-summary').isHidden());
  assert.deepEqual(await route(),planned);
  assert.notDeepEqual(await marker(),endpoint);
  await el('route-tab').click();
  await el('route-resume').click();
  assert(await el('route-resume').isHidden());
  await click([18.08,59.035]);
  const resumed=await route();
  assert.deepEqual(resumed.slice(0,2),planned);
  assert.equal(resumed.length,3);
}

async function mobile({page,spot}){
  const el=id=>page.locator('#'+id);
  await el('tools-tab').tap();
  await el('measure-start').tap();
  assert(await el('sidebar').isHidden());
  for(const p of [a,b,c])await page.touchscreen.tap(...await spot(p));
  assert.match(await el('measure-text').innerText(),/Last leg/);
  assert(await el('measure-preview').isHidden());
  for(const id of ['measure-text','measure-undo','measure-finish','measure-clear']){
    const box=await el(id).boundingBox();
    assert(box&&box.x>=0&&box.y>=0&&box.x+box.width<=360&&box.y+box.height<=780,id);
  }
  await el('measure-finish').tap();
  await el('measure-clear').tap();
  assert(await el('measure-bar').isHidden());
}

run(mobile,{viewport:{width:360,height:780},hasTouch:true})
  .then(()=>run(desktop))
  .then(()=>console.log('Measurement checks passed on desktop and touch'))
  .catch(e=>{console.error(e);process.exitCode=1});
