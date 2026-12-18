/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartMarks = (() => {
  // These are raised chart symbols. The light icon does not establish a
  // lighthouse, light character, colour, actual height or navigable side.
  function model(f) {
    if (f?.kind !== 'point' || !Number.isInteger(f.type)) return null;
    const t = f.type;
    if (t >= 0x10100 && t <= 0x1010a) return 'light';
    if (t === 0x10206 || (t >= 0x1020e && t <= 0x10215)) return 'beacon';
    if (t === 0x10207) return 'spar';
    if ((t >= 0x10200 && t <= 0x10205) || (t >= 0x10208 && t <= 0x1020c) || t === 0x10216) return 'buoy';
    return null;
  }
  const supports = f => model(f) !== null;
  const limit = 256;

  // Z-up profiles in units of symbol height. Each row gives the top of
  // the next section as [height, radius, finish]. No IALA colour coding.
  const ink = 0x263e49, steel = 0x8496a2, enamel = 0xfff9ea, lens = 0xe59ecf;
  const profiles = {
    light: [
      [0, .224, ink], [.066, .224, ink], [.098, .197, steel],
      [.56, .12, enamel], [.605, .207, steel], [.665, .207, ink],
      [.665, .133, ink], [.833, .133, lens], [.833, .171, ink],
      [.87, .171, ink], [.968, .04, ink], [1, 0, steel]
    ],
    beacon: [
      [0, .255, ink], [.136, .208, ink], [.136, .122, steel],
      [.718, .092, enamel], [.718, .156, ink], [.8, .156, ink],
      [.938, .156, steel], [1, .123, ink], [1, 0, enamel]
    ],
    buoy: [
      [0, .285, ink], [.129, .333, ink], [.197, .333, steel],
      [.339, .26, enamel], [.44, .127, enamel], [.47, .089, steel],
      [.914, .067, ink], [.961, .064, steel], [1, 0, steel]
    ],
    spar: [
      [0, .138, ink], [.116, .138, ink], [.151, .087, steel],
      [.884, .061, enamel], [.972, .061, ink], [1, 0, steel]
    ]
  };

  // Build one indexed mesh per silhouette. Duplicate the rings at profile
  // transitions for crisp rims and interpolate normals around curved sides.
  function geometry(THREE, name) {
    const pos = [], normal = [], color = [], indices = [];
    const sides = name === 'beacon' ? 4 : 16;
    let z = 0, r = 0;
    for (const [top, radius, finish] of profiles[name]) {
      const start = pos.length / 3, c = new THREE.Color(finish);
      const dz = top - z, dr = radius - r, length = Math.hypot(dz, dr);
      for (let i = 0; i < sides; i++) {
        const angle = 2 * Math.PI * i / sides;
        const x = Math.cos(angle), y = Math.sin(angle);
        pos.push(r*x, r*y, z, radius*x, radius*y, top);
        for (let j = 0; j < 2; j++) {
          normal.push(dz*x/length, dz*y/length, -dr/length);
          color.push(c.r, c.g, c.b);
        }
        const a = start + 2*i, b = start + 2*((i+1) % sides);
        if (r > 0) indices.push(a, b, a+1);
        if (radius > 0) indices.push(b, b+1, a+1);
      }
      z = top;
      r = radius;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    g.setIndex(indices);
    return g;
  }

  const finite = value => Number.isFinite(value) && Number.isFinite(Math.fround(value));
  const valid = p => supports(p?.f) && finite(p.x) && finite(p.y) && finite(p.z)
                     && finite(p.size) && Math.fround(p.size) > 0;
  const distance = p => Number.isFinite(p.distance) && p.distance >= 0 ? p.distance : Math.hypot(p.x, p.y);

  function create(THREE, scene) {
    const material = new THREE.MeshLambertMaterial({vertexColors: true});
    const batches = new Map(), transform = new THREE.Matrix4();
    let disposed = false;
    function batch(name) {
      if (!batches.has(name)) {
        const mesh = new THREE.InstancedMesh(geometry(THREE, name), material, limit);
        mesh.name = 'Chart mark ' + name;
        mesh.count = 0;
        // The caller already culls to its viewport. Instance bounds would
        // otherwise be stale as the chart origin moves on each pan.
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(mesh);
        batches.set(name, mesh);
      }
      return batches.get(name);
    }
    function clear() {
      for (const mesh of batches.values()) {
        mesh.count = 0;
        mesh.visible = false;
      }
    }
    // Return the original features so the chart can retain 2D symbols
    // for skipped records, with no second pass over the scene.
    function update(points, onSkip) {
      clear();
      const rendered = new Set(), candidates = [];
      for (const p of points) {
        if (disposed || !valid(p)) onSkip?.(p);
        else candidates.push(p);
      }
      if (candidates.length > limit) candidates.sort((a, b) => distance(a) - distance(b));
      for (const p of candidates) {
        if (rendered.size >= limit || rendered.has(p.f)) {
          onSkip?.(p);
          continue;
        }
        const mesh = batch(model(p.f));
        transform.makeScale(p.size, p.size, p.size).setPosition(p.x, p.y, p.z);
        mesh.setMatrixAt(mesh.count++, transform);
        rendered.add(p.f);
      }
      for (const mesh of batches.values()) {
        if (!mesh.count) continue;
        mesh.visible = true;
        mesh.instanceMatrix.needsUpdate = true;
      }
      return rendered;
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      for (const mesh of batches.values()) {
        scene.remove(mesh);
        mesh.dispose();
        mesh.geometry.dispose();
      }
      batches.clear();
      material.dispose();
    }
    return {update, clear, dispose};
  }
  return {supports, create};
})();
if (typeof module !== 'undefined') module.exports = ChartMarks;
