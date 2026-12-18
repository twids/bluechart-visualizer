/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert = require('node:assert/strict');
const {Camera} = require('../web/view.js');
const {attach} = require('../web/gestures.js');
const close = (x,y) => assert.ok(Math.abs(x-y) < 1e-7, x + ' != ' + y);
function samePoint(a,b) { close(a[0],b[0]); close(a[1],b[1]); }

// Model the capture phase only. A returned false means the normal chart
// handler will receive the pointer event (for example to plot a route).
function fixture(pitch = 0, limits = {}) {
  const handlers = new Map(), captures = [], calls = [];
  const rect = {left:123, top:51, height:710, width:860};
  const canvas = {
    getBoundingClientRect: () => rect,
    setPointerCapture: id => captures.push(id),
    addEventListener(type, fn, options) {
      assert.equal(options.capture,true);
      assert.equal(options.passive,false);
      handlers.set(type,fn);
    },
    removeEventListener(type, fn, capture) {
      assert.equal(capture,true);
      assert.equal(handlers.get(type),fn);
      handlers.delete(type);
    }
  };
  let camera = new Camera({...rect, center:[18,74], scale:40000, pitch, yaw:.37});
  const detach = attach(canvas, {
    getCamera: () => camera,
    onStart: () => calls.push('start'),
    onChange: view => { calls.push('move'); camera = new Camera({...camera,...view}); },
    onEnd: () => calls.push('end'),
    ...limits
  });
  function send(type,id,x,y,pointerType='touch') {
    let consumed = false, prevented = false;
    handlers.get(type)({
      type, pointerId:id, pointerType, isPrimary:id === 1,
      clientX:x+rect.left, clientY:y+rect.top,
      preventDefault() { prevented = true; },
      stopImmediatePropagation() { consumed = true; }
    });
    assert.equal(prevented,consumed);
    return consumed;
  }
  return {send, calls, captures, detach, handlers, camera:() => camera};
}

for (const pitch of [0,45,60]) {
  const {send, camera, calls, captures, handlers, detach} = fixture(pitch);
  assert.equal(send('pointerdown',1,180,90),false);
  assert.equal(send('pointermove',1,200,100),false);
  const start = camera(), anchor = start.ground(300,100);
  assert.equal(send('pointerdown',2,400,100),true);
  assert.deepEqual(captures,[2]);
  // Quarter turn counterclockwise, double the scale, move the centroid.
  send('pointermove',1,450,540);
  send('pointermove',2,450,140);
  const after = camera();
  close(after.scale,80000);
  close(after.yaw,start.yaw+Math.PI/2);
  samePoint(after.screen(anchor),[450,340]);
  assert.equal(send('pointerup',1,450,540),true);
  assert.equal(send('pointermove',2,34,55),true);
  assert.equal(send('pointerup',2,34,55),true);
  assert.equal(camera(),after,'the trailing finger must not pan');
  assert.deepEqual(calls,['start','move','move','end']);
  for (const kind of ['mouse','pen','touch']) {
    assert.equal(send('pointerdown',1,85,55,kind),false);
    assert.equal(send('pointerup',1,85,55,kind),false);
  }
  detach();
  assert.equal(handlers.size,0);
}
{
  const {send, camera, calls} = fixture(60,{minScale:30000,maxScale:60000});
  const anchor = camera().ground(260,240);
  send('pointerdown',1,160,240);
  send('pointerdown',2,360,240);
  send('pointermove',2,720,240);
  assert.equal(camera().scale,60000);
  samePoint(camera().screen(anchor),[440,240]);
  send('pointermove',2,200,240);
  assert.equal(camera().scale,30000);
  samePoint(camera().screen(anchor),[180,240]);
  assert.equal(send('pointercancel',2,0,0),true);
  assert.equal(send('lostpointercapture',1,0,0),true);
  assert.equal(send('lostpointercapture',2,0,0),false);
  assert.equal(calls.filter(v => v === 'end').length,1);
}
{
  const {send,camera,detach,calls} = fixture();
  const initial = camera();
  send('pointerdown',1,220,110);
  send('pointerdown',2,221,110);
  send('pointermove',2,120,109);
  assert.equal(camera(),initial,'ignore a near-zero baseline');
  send('pointermove',2,120,111);
  close(camera().yaw-initial.yaw,2*Math.atan(.01));
  const before = camera();
  send('pointerdown',3,720,220);
  send('pointermove',2,240,330);
  send('pointerup',3,720,220);
  assert.equal(camera(),before,'third finger should not jump the view');
  const anchor = before.ground(230,220);
  send('pointermove',2,250,300);
  samePoint(camera().screen(anchor),[235,205]);
  detach();
  assert.equal(calls.at(-1),'end');
}
console.log('Touch gesture checks passed: focus, pan, twist, clamping, capture and cancellation');
