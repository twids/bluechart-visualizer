/* SPDX-License-Identifier: GPL-3.0-only */
// Surface detail for the existing terrain pass. One repeating RGBA texture
// supplies wave slopes, canopy lighting and cloud cover for the entire view.
// Only imported with the WebGL renderer. No clock or animation loop.
const SIZE=128;
export const PERIOD=360/16384; // Mercator degrees, about 1.25 km at Vaxholm

export function makePattern(){
  const n=SIZE, pixels=new Uint8ClampedArray(n*n*4);
  let seed=8147;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const smooth=t=>t*t*(3-2*t);
  // All fields wrap in both axes, including the finite differences.
  function octave(field,w,h,weight){
    const samples=Float32Array.from({length:w*h},random);
    for(let y=0;y<n;y++){
      const v=y*h/n,j=Math.floor(v),fy=smooth(v-j),a=j*w,b=((j+1)%h)*w;
      for(let x=0;x<n;x++){
        const u=x*w/n,i=Math.floor(u),fx=smooth(u-i),k=(i+1)%w;
        const lo=samples[a+i]*(1-fx)+samples[a+k]*fx;
        const hi=samples[b+i]*(1-fx)+samples[b+k]*fx;
        field[y*n+x]+=weight*((lo-.5)*(1-fy)+(hi-.5)*fy);
      }
    }
  }
  const waves=new Float32Array(n*n),clouds=new Float32Array(n*n);
  for(let f=4;f<=64;f*=2){
    octave(waves,f/2,f*2,1/Math.sqrt(f));
    octave(clouds,f,f,2.4/Math.sqrt(f));
  }
  // Lit crowns with darker gaps form the canopy even at low zoom.
  const canopy=new Float32Array(n*n);
  const index=(x,y)=>(y&(n-1))*n+(x&(n-1));
  for(let count=0;count<620;count++){
    const cx=random()*n,cy=random()*n,r=1.8+random()*3.4;
    for(let y=Math.ceil(cy-r);y<=cy+r;y++)for(let x=Math.ceil(cx-r);x<=cx+r;x++){
      const dx=(x-cx)/r,dy=(y-cy)/r,cap=1-dx*dx-dy*dy;
      if(cap<=0)continue;
      const i=index(x,y);
      canopy[i]=Math.max(canopy[i],.7*cap+.32*(dy-dx));
    }
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x;
    pixels[i*4]=128+640*(waves[index(x-1,y)]-waves[index(x+1,y)]);
    pixels[i*4+1]=128+370*(waves[index(x,y-1)]-waves[index(x,y+1)]);
    pixels[i*4+2]=canopy[i]*210+random()*30;
    pixels[i*4+3]=128+clouds[i]*160;
  }
  return new Uint8Array(pixels.buffer);
}

export function patternTexture(THREE){
  const texture=new THREE.DataTexture(makePattern(),SIZE,SIZE);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.generateMipmaps=true;
  texture.needsUpdate=true;
  return texture;
}

// Limit only the WebGL layer. Text, depth values and routes stay at the
// display's original resolution on the separate chart canvas.
export function surfaceRatio(width,height,pixelRatio,moving,touch){
  const cap=touch?(moving?1:1.5):(moving?1:2);
  const budget=touch?(moving?400000:1200000):(moving?1000000:6000000);
  return Math.min(cap,Math.max(1,pixelRatio||1),Math.sqrt(budget/(width*height)));
}

// The DEM response has a 0.1 m increment. A single grid edge can be
// shorter than a metre at high zoom, producing bands of alternating light.
// Derive lighting over a wider span, leaving positions and samples alone.
export function lightSlopes(positions,normals,grid,span){
  const {width:w,height:h,elevations_m:data}=grid;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=x+y*w;
    if(data[k]==null||positions[k*3+2]<=0)continue;
    const left=k-Math.min(x,span),right=k+Math.min(w-1-x,span);
    const top=k-w*Math.min(y,span),bottom=k+w*Math.min(h-1-y,span);
    if(data[left]==null||data[right]==null||data[top]==null||data[bottom]==null)continue;
    const a=left*3,b=right*3,c=top*3,d=bottom*3;
    const dx=(positions[a+2]-positions[b+2])/(positions[b]-positions[a]);
    const dy=(positions[d+2]-positions[c+2])/(positions[c+1]-positions[d+1]);
    const nz=1/Math.sqrt(1+dx*dx+dy*dy);
    normals[k*3]=dx*nz;normals[k*3+1]=dy*nz;normals[k*3+2]=nz;
  }
}

// From the camera-relative position to a continuous geographic pattern.
// Integral texture transforms also wrap when the CPU origin is rebased.
export const surfaceShader=`
  uniform sampler2D pattern;
  uniform vec2 patternOrigin;
  uniform float shoreStep;
  uniform bool closeUp;
  varying vec3 localPosition;

  vec3 archipelago(bool land, bool tidal, float light) {
    vec2 p = localPosition.xy * patternScale + patternOrigin;
    vec3 eye = normalize(cameraPosition - localPosition);
    float horizon = 1. - smoothstep(.08,.58,eye.z);
    vec3 haze = night ? vec3(.15,.23,.31) : vec3(.81,.88,.90);
    vec3 rgb;
    if (land || tidal) {
      // The coastline mask wins even at tiny skerries with negative DEM.
      vec4 field = texture2D(pattern,p);
      vec4 detail = texture2D(pattern,mat2(7.,-2.,2.,7.)*p+.042*field.rg);
      float crowns = mix(detail.b,field.b,.19);
      if (!moving) crowns = mix(crowns,texture2D(pattern,mat2(15.,4.,-4.,15.)*p).b,.32);
      float grove = smoothstep(.26,.87,field.a+.31*(detail.a-.5));
      float green = smoothstep(.5,8.,max(metres,0.)+3.*(grove-.4));
      green *= .72+.28*grove;
      vec3 rock = mix(vec3(.50,.47,.43),vec3(.92,.83,.68),.58*detail.a+.42*field.a);
      if (closeUp && !moving) {
        vec4 grit = texture2D(pattern,mat2(34.,-3.,4.,17.)*p);
        rock *= .81+.38*grit.a;
        crowns = mix(crowns,grit.b,.22);
      }
      vec3 trees = mix(vec3(.32,.43,.22),vec3(.09,.265,.20),grove);
      trees += vec3(.32,.33,.13)*crowns;
      rgb = mix(rock,trees,green)*(.89+.20*detail.a)*light;
      if (tidal) rgb = mix(rock,trees,.32);
      if (night) rgb *= vec3(.37,.48,.62);
    } else {
      vec4 swell = texture2D(pattern,mat2(2.,-1.,1.,4.)*p);
      vec2 wave = swell.rg - .5;
      if (!moving) wave += .84*(texture2D(pattern,mat2(6.,1.,-1.,10.)*p).rg - .5);
      vec2 ripple = wave;
      if (closeUp && !moving) {
        ripple = texture2D(pattern,mat2(31.,-4.,4.,53.)*p).rg - .5;
        wave += .56*ripple;
      }
      vec3 normalSea = normalize(vec3(wave*vec2(.32,.25),1.));
      vec3 reflected = reflect(-eye,normalSea);
      float grazing = 1. - clamp(dot(eye,normalSea),0.,1.);
      float fresnel = .20+.8*grazing*grazing;
      vec3 sky = mix(haze,night ? vec3(.115,.19,.32) : vec3(.30,.57,.83),
                     smoothstep(0.,.78,reflected.z));
      if (!moving) {
        // A reflected sky, without rendering a second scene or a cube map.
        vec2 skyUV = .34*reflected.xy/(.38+max(.0,reflected.z));
        float clouds = smoothstep(.37,.91,textureLod(pattern,skyUV,1.2).a);
        sky = mix(sky,night ? vec3(.29,.37,.45) : vec3(.86,.91,.94),clouds*.72);
      }
      float depth = max(-metres,0.);
      vec3 shallows = night ? vec3(.095,.33,.32) : vec3(.245,.665,.665);
      vec3 sea = night ? vec3(.022,.116,.17) : vec3(.065,.345,.455);
      vec3 basin = night ? vec3(.012,.065,.13) : vec3(.04,.23,.345);
      vec3 water = mix(shallows,sea,smoothstep(0.,14.,depth));
      water = mix(water,basin,smoothstep(9.,45.,depth));
      rgb = mix(water,sky,fresnel);
      rgb *= .95+.11*swell.a+.085*wave.y;
      // Use the padded shore texture on this tile for broken reflections.
      // No scenery from a hidden land layer and no new bathymetry.
      if (showLand && !moving) {
        float rippled = clamp(.93+3.*ripple.y+wave.x,.16,1.36);
        vec2 toward = (reflected.xy+.54*ripple)*vec2(1.,-1.)*shoreStep*rippled;
        float nearBank = texture2D(shore,maskUV+toward).r;
        float farBank = texture2D(shore,maskUV+3.*toward).r;
        float reflection = clamp(.72*nearBank+.44*farBank,0.,1.);
        vec3 island = night ? vec3(.05,.12,.13) : vec3(.225,.335,.245);
        rgb = mix(rgb,island,(.27+.54*grazing)*reflection);
        sky *= 1.-.7*reflection;
      }
      // A restrained streak of sun (or moon) on wave crests.
      vec3 halfLight = normalize(eye+normalize(vec3(-.14,.86,.54)));
      float gleam = exp2(1100.*(min(dot(halfLight,normalSea),1.)-1.));
      rgb += gleam * (night ? vec3(.13,.21,.33) : vec3(.49,.39,.27)) * (.38+.5*sky.b);
    }
    return mix(rgb,haze,.31*horizon);
  }`;

// A gabled symbol for charted buildings. Wall colours and roof direction
// are illustrative. No inferred buildings, terrain edits or pick surfaces.
export function createHouses(THREE,scene){
  const limit=160, matrix=new THREE.Matrix4(), factor=new THREE.Vector3(), tint=new THREE.Color();
  const finishes=[0xffffff,0xf6c783,0xfffcf4,0xc55f4d];
  let mesh=null;
  function build(){
    const pos=[],col=[];
    function face(finish,a,b,c,d){
      const color=new THREE.Color(finish);
      for(const point of d?[a,b,c,a,c,d]:[a,b,c]){
        const shade=point[2]<0 ? .24 : 1;
        pos.push(...point);col.push(shade*color.r,shade*color.g,shade*color.b);
      }
    }
    const wall=0xfff5dc,roof=0xac5136,glass=0x284456;
    // The foundation extends into sloping land. Rotate each opposing pair
    // of walls together with its trim to keep outward-facing triangles.
    for(const s of [-1,1]){
      const p=(x,y,z)=>[x*s,y*s,z];
      face(wall,p(-.61,-.4,-.23),p(.61,-.4,-.23),p(.61,-.4,.57),p(-.61,-.4,.57));
      face(wall,p(.61,-.4,-.23),p(.61,.4,-.23),p(.61,.4,.57),p(.61,-.4,.57));
      face(wall,p(.61,-.4,.57),p(.61,.4,.57),p(.61,0,.89));
      face(roof,p(-.68,-.46,.53),p(.68,-.46,.53),p(.68,0,.9),p(-.68,0,.9));
      face(0xfaecd8,p(.616,-.13,.445),p(.616,.13,.445),p(.616,.13,.48),p(.616,-.13,.48));
      face(0x653937,p(-.68,-.46,.48),p(.68,-.46,.48),p(.68,-.46,.53),p(-.68,-.46,.53));
      for(const x of [-.38,.38]){
        face(glass,p(x-.085,-.406,.2),p(x+.085,-.406,.2),p(x+.085,-.406,.39),p(x-.085,-.406,.39));
      }
      face(glass,p(.616,-.09,.2),p(.616,.09,.2),p(.616,.09,.39),p(.616,-.09,.39));
      face(0x6b5240,p(-.085,-.406,0),p(.085,-.406,0),p(.085,-.406,.35),p(-.085,-.406,.35));
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
    g.computeVertexNormals();
    mesh=new THREE.InstancedMesh(g,new THREE.MeshLambertMaterial({vertexColors:true}),limit);
    mesh.name='Charted houses';mesh.frustumCulled=false;mesh.count=0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
  }
  function clear(){
    if(mesh){mesh.count=0;mesh.visible=false}
  }
  function add(coord,x,y,z,size){
    if(!mesh)build();
    if(mesh.count>=limit)return false;
    const seed=(Math.imul(Math.round(coord[0]*1e6),73856093)^Math.imul(Math.round(coord[1]*1e6),19349663))>>>0;
    const angle=(seed%12)*Math.PI/12;
    matrix.makeRotationZ(angle).scale(factor.setScalar(size)).setPosition(x,y,z);
    mesh.setMatrixAt(mesh.count,matrix);
    mesh.setColorAt(mesh.count,tint.setHex(finishes[(seed>>>8)&3]));
    mesh.count++;
    return true;
  }
  function finish(night){
    if(!mesh?.count)return;
    mesh.material.color.setScalar(night ? .26 : 1);
    mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
    mesh.visible=true;
  }
  function dispose(){
    if(!mesh)return;
    scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();mesh=null;
  }
  return {clear,add,finish,dispose};
}

// Close-up pine groups use only elevated interior land vertices. One
// instanced draw for all tiles. Neither the trees nor the houses take part
// in depth sampling, navigation marks or route checks.
export function createGroves(THREE,scene){
  const limit=2048, transform=new THREE.Matrix4(), factor=new THREE.Vector3(), tint=new THREE.Color();
  let mesh=null,signature='',anchor=null,lastPoints=null;
  function build(){
    const pos=[],col=[];
    function pine(x,y,height,radius,green){
      const color=new THREE.Color(green);
      const rim=i=>{
        const angle=i*2*Math.PI/6, r=radius*(i%2 ? .76 : 1);
        return [x+r*Math.cos(angle),y+r*Math.sin(angle),height*(i%2 ? .13 : .24)];
      };
      for(let i=0;i<6;i++){
        pos.push(...rim(i),...rim(i+1),x+.04,y,height);
        for(const v of [.52,.52,1.5])col.push(color.r*v,color.g*v,color.b*v);
      }
    }
    pine(-.33,-.14,.79,.34,0x708849);
    pine(.31,.22,.93,.35,0x43725d);
    pine(.01,-.2,1.17,.29,0x588349);
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
    g.computeVertexNormals();
    mesh=new THREE.InstancedMesh(g,new THREE.MeshLambertMaterial({vertexColors:true}),limit);
    mesh.name='Illustrative pines';mesh.count=0;mesh.frustumCulled=false;
    scene.add(mesh);
  }
  function scatter(tiles,points,unit,touch,ratio){
    anchor=tiles[0];
    const step=Math.max(PERIOD/64,(anchor.east-anchor.west)/(touch?8:16));
    const buildings=new Set();
    const cell=(x,y)=>x*2097152+y;
    for(const f of points)if(f.kind==='point'&&f.type===0x10304){
      const [x,y]=f.projected[0];
      buildings.add(cell(Math.floor(x/step),Math.floor(y/step)));
    }
    const budget=touch?limit/4:limit;
    mesh.count=0;
    for(const tile of tiles){
      const {west,south,east,rise,grid}=tile;
      const count=Math.round((east-west)/step);
      const x0=Math.round(west/step),y0=Math.round(south/step);
      const positions=tile.mesh.geometry.attributes.position.array;
      const n=grid.width-1;
      for(let i=0;i<count*count;i++){
        const x=i%count,y=Math.floor(i/count),a=x0+x,b=y0+y;
        let seed=(Math.imul(a,1597334677)^Math.imul(b,3812015801))>>>0;
        seed=Math.imul(seed^(seed>>>16),2246822519)>>>0;
        if(seed%7<3||buildings.has(cell(a,b)))continue;
        const u=(x+.19+.62*((seed>>>8)&255)/255)/count;
        const v=1-(y+.19+.62*((seed>>>16)&255)/255)/count;
        const k=Math.round(u*n)+grid.width*Math.round(v*n);
        if(!rise[k]||grid.elevations_m[k]<3.2)continue;
        const span=ratio*(6+6*(seed&255)/255);
        const j=3*k;
        transform.makeRotationZ((seed%47)*.134).scale(factor.setScalar(span)).setPosition((west-anchor.west)*unit+positions[j],
          (south-anchor.south)*unit+positions[j+1],positions[j+2]-.26*span);
        mesh.setMatrixAt(mesh.count,transform);
        mesh.setColorAt(mesh.count,tint.setScalar(.76+.56*(seed>>>24)/255));
        if(++mesh.count===budget)return;
      }
    }
  }
  function draw(tiles,points,unit,touch,ratio,night){
    if(!tiles.length){clear();return}
    if(!mesh)build();
    const key=tiles.map(t=>t.mesh.id+'/'+t.shape).join(';')+touch+ratio.toFixed(2);
    if(key!==signature||points!==lastPoints){
      lastPoints=points;
      signature=key;scatter(tiles,points,unit,touch,ratio);
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
    mesh.position.copy(anchor.mesh.position);
    mesh.material.color.setScalar(night ? .18 : 1);
    mesh.visible=mesh.count>0;
  }
  function clear(){if(mesh)mesh.visible=false;signature='';anchor=lastPoints=null}
  function dispose(){
    clear();
    if(!mesh)return;
    scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();mesh=null;
  }
  return {draw,clear,dispose};
}
