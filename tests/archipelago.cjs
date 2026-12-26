/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const assert=require('node:assert/strict');

(async()=>{
  const THREE=await import('../web/vendor/three.module.min.js');
  const {PERIOD,makePattern,patternTexture,surfaceRatio,lightSlopes,createHouses,createGroves}=await import('../web/archipelago.js');
  const field=makePattern();
  assert.equal(field.byteLength,65536);
  assert.deepEqual(makePattern(),field,'geographic texture must be stable across reloads');
  for(let i=0;i<4;i++){
    const channel=field.filter((_,k)=>k%4===i);
    assert(new Set(channel).size>90,'each channel should have usable variation');
  }
  const texture=patternTexture(THREE);
  assert(texture.isDataTexture&&texture.generateMipmaps);
  assert.equal(texture.wrapS,THREE.RepeatWrapping);
  assert.equal(texture.wrapS,texture.wrapT);
  assert.equal(texture.minFilter,THREE.LinearMipmapLinearFilter);
  texture.dispose();

  assert.equal(surfaceRatio(390,705,3,false,true),1.5);
  assert.equal(surfaceRatio(390,705,3,true,true),1);
  assert.equal(surfaceRatio(390,705,1,false,true),1);
  assert.equal(surfaceRatio(390,705,3,false,false),2);
  for(const [w,h] of [[320,568],[844,390],[1280,1024],[4096,2150]]){
    const pixels=w*h;
    for(const moving of [true,false]){
      const r=surfaceRatio(w,h,3,moving,true);
      assert(r>0&&pixels*r*r<=(moving?400000:1200000)+.001);
    }
  }

  const scene=new THREE.Scene(),houses=createHouses(THREE,scene);
  assert.equal(scene.children.length,0,'no house buffers for a view without building points');
  const add=()=>houses.add([18.1,59.2],12,14,9,10);
  for(let i=0;i<160;i++)assert(add());
  assert.equal(add(),false,'buildings beyond the cap fall back to ordinary symbols');
  houses.finish(false);
  assert.equal(scene.children.length,1);
  const [mesh]=scene.children;
  assert(mesh.visible&&mesh.isInstancedMesh&&mesh.count===160);
  const {position,normal}=mesh.geometry.attributes;
  assert(position.count<=48*3);
  for(let i=0;i<normal.count;i++)assert(Math.abs(new THREE.Vector3().fromBufferAttribute(normal,i).length()-1)<1e-6);
  const m=new THREE.Matrix4(),v=new THREE.Vector3();
  mesh.getMatrixAt(0,m);
  assert.deepEqual(v.setFromMatrixPosition(m).toArray(),[12,14,9]);
  assert(Math.abs(v.setFromMatrixScale(m).x-10)<1e-5);
  houses.clear();
  assert(!mesh.visible&&!mesh.count);
  assert(add());houses.finish(true);
  assert(mesh.material.color.r<1);
  const next=new THREE.Matrix4();mesh.getMatrixAt(0,next);
  assert.deepEqual(next,m,'the same feature keeps its orientation');
  assert.equal(scene.children[0],mesh);
  houses.dispose();
  assert.equal(scene.children.length,0);
  // A sloping grid with a single missing sample. Only the lighting
  // normals may change, and they should face west and south on this hill.
  const w=65,n=w-1,side=PERIOD/4,heights=[],vertices=[];
  for(let y=0;y<w;y++)for(let x=0;x<w;x++){
    const z=8+(x+n-y)/10;
    heights.push(z);vertices.push(x,n-y,z);
  }
  const positions=new Float32Array(vertices),normals=new Float32Array(vertices.length);
  const grid={width:w,height:w,elevations_m:heights};
  heights[2]=null;
  const before=positions.slice(),samples=heights.slice();
  lightSlopes(positions,normals,grid,2);
  assert.deepEqual(positions,before);assert.deepEqual(heights,samples);
  assert.equal(normals[2],0,'a missing neighbour leaves the original normal alone');
  const normalAtCenter=new THREE.Vector3().fromArray(normals,3*(w*32+32));
  assert(normalAtCenter.distanceTo(new THREE.Vector3(-.1,-.1,1).normalize())<1e-5);

  const groves=createGroves(THREE,scene);
  const hill={grid,west:0,south:0,east:side,rise:new Float32Array(w*w).fill(8),
    shape:'a',mesh:new THREE.Mesh(new THREE.BufferGeometry())};
  hill.mesh.geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  const points=[],unit=n/side;
  groves.draw([hill],points,unit,true,1,false);
  const [trees]=scene.children;
  assert.equal(scene.children.length,1);
  assert(trees.isInstancedMesh&&trees.visible&&trees.count>0&&trees.count<=64);
  const version=trees.instanceMatrix.version,count=trees.count;
  hill.mesh.position.set(1,2,0);
  groves.draw([hill],points,unit,true,1,true);
  assert.equal(trees.instanceMatrix.version,version,'pan and night mode reuse tree transforms');
  assert.deepEqual(trees.position,hill.mesh.position);
  assert(trees.material.color.r<1);
  trees.getMatrixAt(0,m);
  const [x,y]=v.setFromMatrixPosition(m).toArray();
  const building={kind:'point',type:0x10304,projected:[[x/unit,y/unit]]};
  groves.draw([hill],[building],unit,true,1,false);
  assert.equal(trees.count,count-1,'a building excludes trees from its cell');
  hill.rise.fill(0);hill.shape='water';
  groves.draw([hill],points,unit,true,1,false);
  assert(!trees.visible&&!trees.count,'no groves on submerged or flat vertices');
  groves.clear();groves.dispose();
  assert.equal(scene.children.length,0);
  console.log('Archipelago texture, lighting, mobile resolution, instanced scenery and disposal passed');
})().catch(error=>{console.error(error);process.exitCode=1});
