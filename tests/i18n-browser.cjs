/* SPDX-License-Identifier: GPL-3.0-only */
// Exercise the real interface against synthetic data, including names that
// collide with translations and text that must never become HTML.
'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const {chromium} = require('playwright');
const {serveAsset} = require('./assets.cjs');

const label = '<em>Å & Ö</em> {title} $&';
const point = [17.5, 58.5];
const bounds = [17, 58, 18, 59];
const photos = [false, true].map((perspective, image) => ({
  tile:'VTEST', image, label, coordinates:point, perspective
}));
const chart = {chart_id:'base', chart_title:'Search'};
const fixture = {
  '/api/build-status': {},
  '/api/charts': {charts:[
    {id:'base', title:chart.chart_title, role:'base', status:'supported'},
    {id:'extra', title:'Land', role:'overlay', status:'unreadable'}
  ]},
  '/api/metadata': {
    initial_bbox:bounds, coverage_bbox:bounds, coverage_bounds:bounds,
    limitations:['Technical prototype; not for navigation.'], warnings:[]
  },
  '/api/features': {
    ...chart, features:[{kind:'point', type:0x10500, label:'Zoom in', coords:[point]}],
    warnings:[], stats:{features:1, subdivisions:1, bytes_read:1024, seconds:0.01, effective_bits:23}
  },
  '/api/photos': {...chart, photos, in_view:photos.length, total:photos.length},
  '/api/search': {
    results:[{...chart, label, kind:'point', type:0x10500, coordinates:point, bounds:[...point, ...point], photos}],
    warnings:['Photograph search unavailable for Harbour.']
  },
  '/api/terrain': {available:0}
};
const server = http.createServer((request, response) => {
  const {pathname} = new URL(request.url, 'http://localhost');
  if (Object.hasOwn(fixture, pathname)) {
    response.writeHead(200, {'Content-Type':'application/json'});
    return response.end(JSON.stringify(fixture[pathname]));
  }
  if (pathname === '/api/photo') {
    response.writeHead(200, {'Content-Type':'image/png'});
    return response.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/nCEAAAAASUVORK5CYII=', 'base64'));
  }
  serveAsset(pathname, response);
});

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({headless:true, channel:process.env.BLUECHART_BROWSER || 'msedge'});
    const page = await browser.newPage({viewport:{width:1366, height:880}});
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const find = selector => page.locator(selector);
    const read = selector => find(selector).textContent();
    const toggle = () => find('#language').click();
    await page.goto(base);
    await find('.photo-marker').waitFor();
    assert.equal(await find('html').getAttribute('lang'), 'en');
    assert.equal(await read('#language'), 'SV');
    assert.equal(await read('#status'), 'Chart loaded');
    await page.evaluate(() => {
      window.languageEvents = [];
      document.addEventListener('chartlanguagechange', event => window.languageEvents.push(event.detail.language));
    });
    await toggle();
    assert.equal(await find('html').getAttribute('lang'), 'sv');
    assert.equal(await read('#language'), 'EN');
    assert.equal(await find('#language').getAttribute('aria-label'), 'Byt till engelska');
    assert.equal(await find('#place-query').getAttribute('placeholder'), 'Ö, hamn, ort…');
    assert.equal(await find('#zoom-in').getAttribute('title'), 'Zooma in');
    assert.equal(await read('#layers-tab'), 'Lager');
    assert.equal(await find('#layers-tab svg').count(), 1);
    assert.equal(await read('#status'), 'Sjökort inläst');
    assert.equal(await read('#chart-select option[value="base"]'), 'Search');
    assert.equal(await read('#chart-select option[value="extra"]'), 'Land · tilläggslager · ej tillgängligt');
    assert.equal(await read('#active-chart'), 'Aktivt sjökort: Search');
    assert.match(await read('#limitations'), /Använd inte för navigering/);
    assert.match(await read('#stats'), /1 objekt · 1 sjökortsruta/);
    assert.match(await read('#contour-key'), /30 m.*Djupsiffrorna/);
    await find('[data-layer="speedAreas"]').click();
    assert.equal(await read('#speed-confirm-title'), 'Fartbegränsningar');
    assert.match(await read('#speed-confirm-message'), /fartgränser kan vara inaktuella/);
    await find('#speed-cancel').click();
    assert.equal(await read('#photo-status'), '2 bilder i området.');
    assert.equal(await find('.photo-marker').getAttribute('title'), label + ' · 2 bilder');
    await find('.photo-marker').click();
    await find('#photo-image').waitFor();
    assert.equal(await read('#photo-title'), label);
    assert.equal(await find('#photo-title em').count(), 0);
    assert.equal(await read('#photo-caption'), 'Lodbild · 1 av 2');
    await find('#photo-next').click();
    assert.equal(await read('#photo-caption'), 'Snedbild · 2 av 2');
    assert.equal(await find('#photo-image').getAttribute('alt'), 'Snedbild över ' + label);
    await find('#photo-close').click();

    const input = find('#place-query');
    await input.fill(label);
    await input.press('Enter');
    await find('#full-search-results .photo-badge').waitFor();
    assert.equal(await read('#results-heading'), 'Träffar för ”' + label + '”');
    assert.equal(await find('#results-heading em').count(), 0);
    assert.match(await read('#results-summary'), /1 träff\. Bildsökning .* Harbour\./);
    assert.match(await read('#full-search-results .photo-badge'), /2 flygbilder/);
    await toggle();
    assert.equal(await input.inputValue(), label);
    assert.equal(await read('#results-heading'), 'Results for “' + label + '”');
    assert.match(await read('#results-summary'), /Photograph search unavailable/);
    assert.equal(await read('#full-search-results strong'), label);
    assert.equal(await find('#layers-tab svg').count(), 1);
    await find('#close-results').click();

    await find('#route-tab').click();
    await find('#route-manual').click();
    await find('#chart').click({position:{x:200, y:220}});
    await find('#chart').click({position:{x:330, y:340}});
    await find('#route-distance').waitFor();
    const distance = await read('#route-distance-value');
    assert.ok(Number(distance) > 0);
    await toggle();
    assert.equal(await read('#route-kind'), 'Manuell rutt');
    assert.equal(await read('#route-distance-value'), distance);
    assert.equal(await find('#route-manual').getAttribute('aria-pressed'), 'true');
    assert.match(await read('#route-warning'), /Använd inte för navigering/);
    assert.equal(await find('#route-undo').isEnabled(), true);
    assert.deepEqual(await page.evaluate(() => window.languageEvents), ['sv','en','sv']);
    await find('#route-clear').click();
    await find('#view-3d').click();
    assert.match(await find('#chart').getAttribute('aria-label'), /^Sjökort i 3D/);
    assert.match(await find('#pitch').getAttribute('aria-valuetext'), /grader/);
    assert.equal(await page.evaluate(() => localStorage.getItem('bluechart.language')), 'sv');
    await page.reload();
    await find('.photo-marker').waitFor();
    assert.equal(await find('html').getAttribute('lang'), 'sv');
    assert.equal(await read('#status'), 'Sjökort inläst');
    assert.equal(await read('#photo-status'), '2 bilder i området.');
    await toggle();
    assert.equal(await read('#status'), 'Chart loaded');
    assert.equal(await find('#zoom-in').getAttribute('aria-label'), 'Zoom in');
    assert.equal(await read('#photo-status'), '2 photos in this area.');
    // A privacy setting may prevent both reading and saving language. It
    // should still be possible to switch in the current document.
    await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage blocked', 'SecurityError'); }
    }));
    await page.setViewportSize({width:390, height:844});
    await page.goto(base);
    await page.waitForFunction(() => document.getElementById('status').textContent === 'Chart loaded');
    await page.evaluate(() => {
      document.getElementById('zoom-out').title = 'Manual title';
      document.getElementById('photo-title').textContent = 'Search';
    });
    await toggle();
    assert.equal(await read('#status'), 'Sjökort inläst');
    assert.equal(await find('#zoom-out').getAttribute('title'), 'Manual title');
    assert.equal(await read('#photo-title'), 'Search');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(errors, []);
    console.log('Live language switching, route preservation and safe chart labels passed');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
