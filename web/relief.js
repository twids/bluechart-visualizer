/* SPDX-License-Identifier: GPL-3.0-only */
// Loaded only when the user asks for 3D. Chart coordinates on the GPU are
// relative to the camera centre so harbour details survive high zoom.
import * as THREE from './vendor/three.module.min.js';
import {PERIOD, createGroves, createHouses, lightSlopes, patternTexture, surfaceRatio, surfaceShader} from './archipelago.js';

const UNIT = 100000;
const vertexShader = `
  attribute float elevation;
  varying vec2 maskUV;
  varying vec3 slope;
  varying float metres;
  varying vec3 localPosition;
  void main() {
    maskUV = uv;
    slope = normal;
    metres = elevation;
    localPosition = (modelMatrix * vec4(position,1.)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }`;
const fragmentShader = `
  uniform sampler2D shore, aerial;
  uniform vec4 aerialFrame;
  uniform float aerialOpacity;
  uniform bool showLand, showWater, night, bottom, moving, scenery;
  varying vec2 maskUV;
  varying vec3 slope;
  varying float metres;
  const float patternScale = ${1/(UNIT*PERIOD)};
  ${surfaceShader}
  void main() {
    vec2 sampleArea = texture2D(shore,maskUV).rg;
    // The vector mask, never the sign of a triangle's mean height,
    // determines whether this fragment is rock, intertidal or open water.
    bool land = sampleArea.r > .72;
    bool tidal = !land && sampleArea.r > .28;
    if ((land && !showLand) || (!land && !showWater)) discard;
    vec3 n = normalize(slope);
    float diffuse = dot(n, normalize(vec3(-.57,.54,.79)));
    float light = clamp(.68+.46*diffuse,.53,1.20);
    vec3 rgb;
    if (scenery) {
      rgb = archipelago(land,tidal,light);
    } else if (land || tidal) {
      float z = max(metres,0.);
      vec3 beach = night ? vec3(.38,.40,.30) : vec3(.91,.855,.68);
      vec3 forest = night ? vec3(.17,.30,.24) : vec3(.41,.61,.43);
      vec3 peak = night ? vec3(.24,.34,.29) : vec3(.58,.68,.49);
      vec3 hill = mix(forest,peak,smoothstep(23.,110.,z));
      rgb = mix(beach,hill,.15+.85*smoothstep(0.,13.,z))*light;
      if (tidal) rgb = mix(beach,forest,.4);
    } else {
      float depth = max(-metres,0.);
      vec3 shallow = night ? vec3(.14,.37,.38) : vec3(.66,.88,.87);
      vec3 deep = night ? vec3(.035,.12,.19) : vec3(.10,.35,.53);
      if (bottom) {
        float t = clamp(sqrt(depth/65.),0.,1.);
        rgb = mix(shallow,deep,t)*light;
        if (!moving) {
          // Interpolated relief is illustrative. Chart soundings stay separate.
          float interval = depth < 30. ? 5. : 10.;
          float contour = abs(fract(depth/interval+.5)-.5)*interval;
          float rate = fwidth(depth);
          float lw = min(interval*.19,max(rate*.8,.012));
          float lines = (1.-smoothstep(lw*.16,lw,contour))*smoothstep(.2,1.,depth);
          // A flat shelf at an exact multiple of 5 m isn't a filled contour.
          lines *= smoothstep(.001,.036,rate);
          rgb = mix(rgb,vec3(.86,.95,.98),.36*lines);
        }
      } else {
        vec3 mid = night ? vec3(.09,.24,.31) : vec3(.34,.69,.79);
        rgb = mix(shallow,mid,smoothstep(0.,16.,depth));
        rgb = mix(rgb,deep,smoothstep(12.,86.,depth)*.69);
      }
    }
    if (!bottom && aerialOpacity>0.) {
      vec2 uv = aerialFrame.xy + maskUV * aerialFrame.zw;
      if (all(greaterThanEqual(uv,vec2(0.))) && all(lessThanEqual(uv,vec2(1.)))) {
        vec4 photo = texture2D(aerial,uv);
        float shade = land ? mix(1.,light,.7) : 1.;
        rgb = mix(rgb,photo.rgb*shade*(night ? .48 : 1.),photo.a*aerialOpacity);
      }
    }
    gl_FragColor = vec4(rgb,1.);
  }`;

export function createRelief({onLoss, onRestore}) {
  const view = document.createElement('canvas');
  const gl = view.getContext('webgl2',{alpha:true,antialias:true,premultipliedAlpha:true});
  if (!gl) throw Error('WebGL unavailable');
  const renderer = new THREE.WebGLRenderer({canvas:view,context:gl,alpha:true,antialias:true});
  renderer.setClearColor(0,0);
  view.addEventListener('webglcontextlost',event=>{event.preventDefault();onLoss()});
  view.addEventListener('webglcontextrestored',onRestore);
  const scene = new THREE.Scene(), eye = new THREE.PerspectiveCamera();
  const sky = new THREE.HemisphereLight(0xfffefa,0xacc7d7,1.85);
  sky.position.set(0,0,1);
  const sun = new THREE.DirectionalLight(0xfff6e5,2.25);
  sun.position.set(-5,5,8);
  scene.add(sky,sun);
  const marks = ChartMarks.create(THREE,scene);
  const houses = createHouses(THREE,scene);
  const groves = createGroves(THREE,scene);
  const coarse=matchMedia('(pointer: coarse)');
  const patternOrigin=new THREE.Vector2();
  let pattern=null;
  const meshes = new Map(), ray = new THREE.Raycaster();
  let lastCamera=null, settings=null, lastFeatures=null, mosaic=null, imagery=null;
  function drop(tile){
    scene.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    tile.texture.dispose();
    tile.mesh.material.dispose();
    meshes.delete(tile.key);
  }
  function clear(){
    for(const tile of meshes.values())drop(tile);
    marks.clear();houses.clear();groves.clear();
    imagery?.dispose();imagery=null;mosaic=null;
    lastFeatures=null; lastCamera=null;
  }
  const maskSize=grid=>grid.width>=129?768:384;
  function build(entry,polygons){
    const {grid,key}=entry,{bounds:b,width:w,height:h,elevations_m:data}=grid;
    const mask=TerrainGrid.mask(polygons,b,maskSize(grid));
    const texture=new THREE.CanvasTexture(mask.canvas);
    texture.flipY=false;
    texture.generateMipmaps=false;texture.minFilter=THREE.LinearFilter;
    const geo=new THREE.BufferGeometry(), size=w*h;
    const positions=new Float32Array(size*3),uv=new Float32Array(size*2);
    const elevation=new Float32Array(size), rise=new Float32Array(size), floor=new Float32Array(size);
    const west=b[0],south=TerrainGrid.mercator(b[1]),east=b[2],north=TerrainGrid.mercator(b[3]);
    const faces=[];
    for(let j=0;j<h;j++){
      const lat=b[3]-(b[3]-b[1])*j/(h-1),y=TerrainGrid.mercator(lat),v=(north-y)/(north-south);
      const metres=TerrainGrid.metres(lat);
      for(let i=0;i<w;i++){
        const k=j*w+i,u=i/(w-1),z=data[k];
        positions[3*k]=(east-west)*u*UNIT;
        positions[3*k+1]=(y-south)*UNIT;
        uv[2*k]=mask.pad+u*mask.span;uv[2*k+1]=mask.pad+v*mask.span;
        // Picking, gap shading and both triangles require the same four samples.
        if(i<w-1&&j<h-1&&z!=null&&data[k+w]!=null&&data[k+1]!=null&&data[k+w+1]!=null){
          faces.push(k,k+w,k+1,k+1,k+w,k+w+1);
        }
        if(z===null)continue;
        const side=mask.side(u,v,.85/(w-1));
        elevation[k]=z;
        if(side>0)rise[k]=Math.max(0,z)*side*UNIT/metres;
        if(side<0)floor[k]=Math.min(0,z)*-side*UNIT/metres;
      }
    }
    geo.setIndex(faces);
    geo.setAttribute('position',new THREE.BufferAttribute(positions,3));
    geo.setAttribute('uv',new THREE.BufferAttribute(uv,2));
    geo.setAttribute('elevation',new THREE.BufferAttribute(elevation,1));
    const uniforms={shore:{value:texture},bottom:{value:false},moving:{value:false},night:{value:false},showWater:{value:true},showLand:{value:true}};
    uniforms.scenery={value:false};
    uniforms.closeUp={value:false};
    uniforms.pattern={value:null};
    uniforms.patternOrigin={value:patternOrigin};
    // Keep every sample inside the twenty texels of shared coastal padding.
    uniforms.shoreStep={value:Math.min(3.5/mask.canvas.width,.004*PERIOD/(east-west)*mask.span)};
    uniforms.aerial={value:null};
    uniforms.aerialOpacity={value:0};
    uniforms.aerialFrame={value:new THREE.Vector4()};
    const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms,side:THREE.DoubleSide});
    const mesh=new THREE.Mesh(geo,material);
    const spacing=(east-west)*TerrainGrid.metres((b[1]+b[3])*.5)/(w-1);
    const lightSpan=Math.min(12,Math.round(2.4/spacing));
    const tile={key,mesh,grid,mask,texture,rise,floor,west,south,east,north,uniforms,lightSpan};
    meshes.set(key,tile);scene.add(mesh);
    return tile;
  }
  function shape(tile,options,adjacent){
    const {mesh,grid,rise,floor,uniforms}=tile;
    const {land,water,bottom,night,heightScale,depthScale}=options;
    uniforms.bottom.value=bottom;
    uniforms.moving.value=options.moving;
    uniforms.scenery.value=options.scenery;
    uniforms.closeUp.value=options.closeUp;
    uniforms.pattern.value=options.scenery?pattern:null;
    uniforms.night.value=night;
    uniforms.showLand.value=land;uniforms.showWater.value=water;
    uniforms.aerial.value=imagery;
    uniforms.aerialOpacity.value=options.aerial?.opacity||0;
    if(mosaic){
      const {mask,west,north,east,south}=tile;
      const sx=(east-west)/mask.span/mosaic.width,sy=(north-south)/mask.span/mosaic.height;
      uniforms.aerialFrame.value.set((west-mosaic.west)/mosaic.width-mask.pad*sx,
        (mosaic.north-north)/mosaic.height-mask.pad*sy,sx,sy);
    }
    // A replacement coarse mesh may have a different shoreline at the same
    // address. Only its fine neighbours need their seam recomputed.
    const edges=adjacent.map(t=>t&&t.grid.width*2-1===grid.width?t.mesh.id:0);
    const smooth=options.scenery&&land&&tile.lightSpan>1;
    const id=[land,water,bottom,heightScale,depthScale,smooth,...edges].join(':');
    if(tile.shape===id)return;
    const geo=mesh.geometry, pos=geo.attributes.position, array=pos.array;
    const elevation=geo.attributes.elevation;
    elevation.array.set(grid.elevations_m);
    for(let i=0;i<rise.length;i++){
      array[i*3+2]=(land?rise[i]*heightScale:0)+(water&&bottom?floor[i]*depthScale:0);
    }
    // Share coarse vertices along mixed LOD boundaries. Both levels then
    // interpolate the same edge even when a far tile uses fewer samples.
    const n=grid.width;
    for(let edge=0;edge<4;edge++){
      const other=adjacent[edge];
      if(!other || other.grid.width*2-1!==n)continue;
      const m=other.grid.width, src=other.mesh.geometry.attributes.position.array;
      const otherIndex=t=>[t*m+m-1,t*m,(m-1)*m+t,t][edge];
      for(let i=0;i<n;i++){
        const k=[i*n,i*n+n-1,i,(n-1)*n+i][edge];
        const a=otherIndex(i>>1),b=otherIndex((i+1)>>1);
        if(other.grid.elevations_m[a]==null||other.grid.elevations_m[b]==null)continue;
        array[k*3+2]=(src[a*3+2]+src[b*3+2])/2;
        const heights=other.mesh.geometry.attributes.elevation.array;
        elevation.array[k]=(heights[a]+heights[b])/2;
      }
    }
    pos.needsUpdate=true;elevation.needsUpdate=true;
    geo.computeVertexNormals();
    if(smooth)lightSlopes(array,geo.attributes.normal.array,grid,tile.lightSpan);
    geo.computeBoundingSphere();geo.computeBoundingBox();
    tile.shape=id;
  }
  function at(p){
    for(const tile of meshes.values()){
      if(p[0]>=tile.west&&p[0]<=tile.east&&p[1]>=tile.south&&p[1]<=tile.north)return tile;
    }
  }
  function offset(p,anchor='terrain'){
    const t=at(p);
    if(!t||!settings)return 0;
    const u=(p[0]-t.west)/(t.east-t.west),v=(t.north-p[1])/(t.north-t.south);
    const {width:w,height:h,bounds:b,elevations_m:data}=t.grid;
    const land=t.mask.at(u,v)>180;
    if(land?!settings.land:(!settings.bottom||anchor==='surface'||!settings.water))return 0;
    const x=u*(w-1),y=(b[3]-TerrainGrid.latitude(p[1]))/(b[3]-b[1])*(h-1);
    const i=Math.max(0,Math.min(w-2,Math.floor(x))),j=Math.max(0,Math.min(h-2,Math.floor(y)));
    const k=j*w+i,dx=x-i,dy=y-j,arr=t.mesh.geometry.attributes.position.array;
    const indices=dx+dy<=1?[k,k+1,k+w]:[k+w+1,k+w,k+1];
    if(data[k]==null||data[k+1]==null||data[k+w]==null||data[k+w+1]==null)return 0;
    const [a,c,d]=indices.map(m=>arr[m*3+2]);
    const z=dx+dy<=1?a+(c-a)*dx+(d-a)*dy:a+(c-a)*(1-dx)+(d-a)*(1-dy);
    return (land?Math.max(0,z):Math.min(0,z))/UNIT;
  }
  function render(ctx,camera,entries,polygons,points,options){
    const {scale,width,height,center,sin,cos,yawSin,yawCos}=camera;
    const metres=TerrainGrid.metres(TerrainGrid.latitude(center[1])),pixelsPerMetre=scale/metres;
    options.closeUp=pixelsPerMetre>.8;
    lastCamera=camera;settings=options;
    if(options.scenery){
      pattern??=patternTexture(THREE);
      // Rebase in double precision before passing coordinates to the GPU.
      patternOrigin.set(center[0]/PERIOD%1,center[1]/PERIOD%1);
    }
    const image=options.aerial?.image||null;
    if(mosaic!==image){
      imagery?.dispose();mosaic=image;
      imagery=image?new THREE.CanvasTexture(image.canvas):null;
      if(imagery){
        imagery.flipY=false;
        imagery.userData.revision=image.revision;
      }
    }else if(imagery&&imagery.userData.revision!==image.revision){
      // New pixels in the same geographic frame. Keep the texture allocation
      // and avoid uploading the canvas again on unrelated camera updates.
      imagery.userData.revision=image.revision;
      imagery.needsUpdate=true;
    }
    // Keep the exact shoreline and mesh. Reduce only the number of shaded
    // pixels during a gesture, without reallocating terrain buffers.
    const ratio=surfaceRatio(width,height,window.devicePixelRatio,options.moving,options.scenery&&coarse.matches);
    const sw=Math.max(1,Math.round(width*ratio)),sh=Math.max(1,Math.round(height*ratio));
    if(view.width!==sw||view.height!==sh)renderer.setSize(sw,sh,false);
    const range=camera.distance/scale*UNIT;
    eye.fov=360/Math.PI*Math.atan(height/(2*camera.distance));eye.aspect=width/height;
    eye.near=range*.005;eye.far=range*20;eye.updateProjectionMatrix();
    eye.position.set(-yawSin*sin*range,-yawCos*sin*range,cos*range);
    eye.up.set(yawSin*cos,yawCos*cos,sin);
    eye.lookAt(0,0,0);
    const keys=new Set(entries.map(t=>t.key));
    for(const t of meshes.values())if(!keys.has(t.key))drop(t);
    const tiles=new Map();
    for(const entry of entries){
      let t=meshes.get(entry.key);
      if(t&&(entry.grid!==t.grid||!TerrainGrid.sameMask(lastFeatures,polygons,t.grid.bounds,maskSize(t.grid)))){
        drop(t);t=null;
      }
      if(!t)t=build(entry,polygons);
      t.mesh.position.set((t.west-center[0])*UNIT,(t.south-center[1])*UNIT,0);
      tiles.set(entry.i+','+entry.j,t);
    }
    lastFeatures=polygons;
    for(const {i,j,key} of [...entries].sort((a,b)=>a.size-b.size)){
      const adjacent=[[i-1,j],[i+1,j],[i,j+1],[i,j-1]].map(v=>tiles.get(v.join(',')));
      shape(meshes.get(key),options,adjacent);
    }
    houses.clear();
    if(options.scenery&&options.land&&options.closeUp){
      // Bound the apparent size of decorative trees just like chart symbols.
      const size=Math.min(UNIT/metres,2.4*UNIT/scale);
      groves.draw([...tiles.values()],points,UNIT,coarse.matches,size,options.night);
    }else groves.clear();
    const buildings=options.scenery&&options.land&&pixelsPerMetre>.2;
    const symbols=[], projected=new Map();
    if(options.symbols)for(const f of points){
      const house=buildings&&f.kind==='point'&&f.type===0x10304;
      if(!house&&!ChartMarks.supports(f))continue;
      const p=f.projected[0],up=offset(p,'surface');
      const [x,y]=camera.screen([p[0],p[1],up]);
      if(!Number.isFinite(x)||x<0||x>width||y<0||y>height)continue;
      const size=(house?Math.min(24,Math.max(9,pixelsPerMetre*11)):25)*UNIT/scale;
      const east=(p[0]-center[0])*UNIT,north=(p[1]-center[1])*UNIT;
      if(house){
        if(!sampleAt(f.coords[0])?.land||!houses.add(f.coords[0],east,north,up*UNIT,size))continue;
      }else symbols.push({f,x:east,y:north,z:up*UNIT,size});
      projected.set(f,camera.screen([p[0],p[1],up+.46*size/UNIT]));
    }
    const drawn=marks.update(symbols);
    for(const {f} of symbols)if(!drawn.has(f))projected.delete(f);
    houses.finish(options.night);
    renderer.render(scene,eye);
    ctx.drawImage(view,0,0,width,height);
    return projected;
  }
  function pick(x,y){
    if(!lastCamera||!settings)return null;
    const c=lastCamera;
    ray.setFromCamera({x:x/c.width*2-1,y:1-y/c.height*2},eye);
    const first=ray.intersectObjects(Array.from(meshes.values(),t=>t.mesh),false)[0];
    if(!first)return null;
    const p=[c.center[0]+first.point.x/UNIT,c.center[1]+first.point.y/UNIT];
    return sampleAt([p[0],TerrainGrid.latitude(p[1])]);
  }
  function sampleAt(coord){
    if(!settings)return null;
    const p=[coord[0],TerrainGrid.mercator(coord[1])];
    const tile=at(p);
    if(!tile)return null;
    const u=(p[0]-tile.west)/(tile.east-tile.west),v=(tile.north-p[1])/(tile.north-tile.south);
    const land=tile.mask.at(u,v)>180;
    if(land?!settings.land:!settings.water)return null;
    const value=TerrainGrid.sample(tile.grid,...coord);
    if(value===null)return null;
    return {coord,value,land,spacing:tile.grid.source_spacing_m};
  }
  function dispose(){clear();marks.dispose();houses.dispose();groves.dispose();pattern?.dispose();renderer.dispose()}
  return {render,offset,pick,sampleAt,clear,dispose};
}
