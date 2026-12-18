/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Synthetic records and the same local Three.js module used by the viewer.
const assert = require('node:assert/strict');
const marks = require('../web/marks.js');
const {describe} = require('../web/features.js');
const point = (type, x = 0) => ({f: {kind: 'point', type}, x, y: -3, z: 7, size: 12});

async function main() {
  const THREE = await import('../web/vendor/three.module.min.js');
  const scene = new THREE.Scene();
  const layer = marks.create(THREE, scene);
  const all = [];
  for (let type = 0x10100; type <= 0x102ff; type++) {
    const p = point(type, type - 0x10100);
    const knownMark = /\b(light|buoy|beacon)\b/i.test(describe(p.f).name);
    assert.equal(marks.supports(p.f), knownMark, type.toString(16));
    if (knownMark) all.push(p);
  }
  for (const f of [null, {kind:'line',type:0x10101}, {kind:'polygon',type:0x10100},
                   {kind:'point',type:0x10200 + .5}, point(0x10308).f, point(0x1020d).f]) {
    assert.equal(marks.supports(f), false);
  }
  assert.equal(scene.children.length, 0, 'allocate batches on demand');
  assert.deepEqual(layer.update(all), new Set(all.map(p => p.f)));
  const meshes = scene.children.slice();
  assert.equal(meshes.length, 4);
  assert.equal(meshes.reduce((sum, mesh) => sum + mesh.count, 0), all.length);
  assert.equal(new Set(meshes.map(m => m.material)).size, 1);
  const sources = new Set(all.map(p => p.x));
  for (const mesh of meshes) {
    assert.ok(mesh.isInstancedMesh && mesh.visible && mesh.material.vertexColors);
    const g = mesh.geometry;
    g.computeBoundingBox();
    assert.equal(g.boundingBox.min.z, 0);
    assert.equal(g.boundingBox.max.z, 1);
    for (let i = 0; i < mesh.count; i++) {
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(i, m);
      const x = m.elements[12];
      assert.ok(sources.delete(x));
      assert.deepEqual(m, new THREE.Matrix4().makeScale(12, 12, 12).setPosition(x, -3, 7));
    }
    // The viewer uses front-face culling rules and lighting in a Z-up scene.
    // Check winding, absence of collapsed caps, and shading normals.
    const {position, normal, color} = g.attributes;
    assert.equal(color.count, position.count);
    assert.equal(normal.count, position.count);
    for (let i = 0; i < g.index.count; i += 3) {
      const ids = [g.index.getX(i), g.index.getX(i+1), g.index.getX(i+2)];
      const [a,b,c] = ids.map(j => new THREE.Vector3().fromBufferAttribute(position, j));
      const cross = b.sub(a).cross(c.sub(a));
      for (const j of ids) {
        const n = new THREE.Vector3().fromBufferAttribute(normal, j);
        assert.ok(Math.abs(n.length() - 1) < 1e-6 && cross.dot(n) > 0);
      }
    }
  }
  assert.equal(sources.size, 0);
  layer.clear();
  assert.ok(meshes.every(m => !m.visible && !m.count));

  const sample = point(0x10207);
  const bad = [null, point(0x10400), point(NaN), {...sample, x: Infinity}, {...sample, z: NaN},
               {...sample, size: 0}, {...sample, size: -1}, {...sample, size: '12'}];
  const skipped = [];
  assert.deepEqual(layer.update([...bad, sample], p => skipped.push(p)), new Set([sample.f]));
  assert.deepEqual(skipped, bad);
  assert.equal(scene.children.filter(m => m.visible).length, 1);
  assert.ok(scene.children.every((m, i) => m === meshes[i]), 'reuse batches');

  const crowded = Array.from({length: 260}, (_, i) => point(0x10200, 260-i));
  const overflow = [];
  const selected = layer.update(crowded, p => overflow.push(p));
  assert.equal(selected.size, 256);
  assert.equal(overflow.length, 4);
  assert.ok(crowded.slice(0, 4).every(p => overflow.includes(p)), 'skip most distant');
  crowded[0].distance = 0;
  assert.ok(layer.update(crowded).has(crowded[0].f), 'optional camera distance wins');
  assert.equal(crowded[0].x, 260, 'keep caller order');
  const resources = [meshes[0].material, ...meshes, ...meshes.map(m => m.geometry)];
  let released = 0;
  for (const resource of resources) resource.addEventListener('dispose', () => released++);
  layer.dispose();
  layer.dispose();
  assert.equal(released, resources.length);
  assert.equal(scene.children.length, 0);
  assert.equal(layer.update(all).size, 0);
  console.log('3D chart marks passed: taxonomy, geometry, placement, limits, fallback and disposal');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
