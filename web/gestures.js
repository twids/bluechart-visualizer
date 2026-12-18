/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartGestures = (() => {
  const {Camera} = typeof module !== 'undefined' && module.exports ? require('./view.js') : ChartView;
  const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

  function measure(contacts, rect) {
    const [a, b] = contacts.values();
    const dx = b[0] - a[0], dy = a[1] - b[1]; // screen Y runs down, chart yaw is counterclockwise
    return {
      x: (a[0] + b[0])/2 - rect.left,
      y: clamp((a[1] + b[1])/2 - rect.top, 0, rect.height),
      span: Math.hypot(dx, dy),
      angle: Math.atan2(dy, dx)
    };
  }

  function attach(canvas, {getCamera, onStart, onChange, onEnd, minScale = 3, maxScale = 1400000}) {
    const contacts = new Map();
    let active = false, start = null;
    function reset() {
      contacts.clear();
      start = null;
      if (active) {
        active = false;
        onEnd();
      }
    }
    function move() {
      // Rebase when returning from a third contact or a near-zero span.
      // This avoids an arbitrary half-turn as two fingers cross each other.
      if (contacts.size !== 2) { start = null; return; }
      const m = measure(contacts, canvas.getBoundingClientRect());
      if (m.span < 8) { start = null; return; }
      if (!start) {
        const c = getCamera();
        start = {camera:c, anchor:c.ground(m.x, m.y), span:m.span, angle:m.angle, yaw:c.yaw};
        return;
      }
      const delta = m.angle - start.angle;
      start.yaw += Math.atan2(Math.sin(delta), Math.cos(delta));
      start.angle = m.angle;
      const {camera, anchor, yaw} = start;
      const scale = clamp(camera.scale * m.span/start.span, minScale, maxScale);
      // Solve for the new centre after applying both scale and yaw, even
      // when perspective is enabled or the zoom limit has been reached.
      const at = new Camera({...camera, center:[0,0], scale, yaw}).ground(m.x, m.y);
      onChange({center:[anchor[0]-at[0], clamp(anchor[1]-at[1], -175, 175)], scale, yaw});
    }
    function handle(e) {
      if (e.pointerType !== 'touch') return;
      const id = e.pointerId, down = e.type === 'pointerdown', moving = e.type === 'pointermove';
      if (down && e.isPrimary && contacts.size) reset();
      if (!down && !contacts.has(id)) return;
      if (down || moving) contacts.set(id, [e.clientX, e.clientY]);
      else contacts.delete(id);
      // Leave single touches to the chart, including route-point drags.
      // Once claimed, swallow the trailing finger until all touches lift.
      if (!active && contacts.size < 2) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (down) canvas.setPointerCapture(id);
      if (!active) {
        active = true;
        onStart();
      }
      if (contacts.size) move();
      else reset();
    }
    const events = ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'];
    for (const type of events) canvas.addEventListener(type, handle, {capture:true, passive:false});
    const win = canvas.ownerDocument?.defaultView;
    win?.addEventListener('blur', reset);
    return () => {
      for (const type of events) canvas.removeEventListener(type, handle, true);
      win?.removeEventListener('blur', reset);
      reset();
    };
  }
  return {attach};
})();
if (typeof module !== 'undefined') module.exports = ChartGestures;
