/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// Web Mercator squares in the same angular units as ChartView. Grid rows in the
// HTTP response are equidistant in latitude, not in projected coordinates.
const TerrainGrid = (() => {
  const rad = Math.PI / 180;
  const mercator = lat => Math.asinh(Math.tan(lat * rad)) / rad;
  const latitude = y => Math.atan(Math.sinh(y * rad)) / rad;
  const metres = lat => 111320 * Math.cos(lat * rad);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const LIMIT = 12;
  const edge = mercator(85);
  function plan(camera) {
    const corners = [[0,0],[camera.width,0],[camera.width,camera.height],[0,camera.height]]
      .map(p => camera.ground(...p));
    // At close range a raised hillside below the chart plane's near edge
    // can still project into the viewport. Extend only that edge, keeping
    // the same tile limit and progressively coarser levels for large views.
    const ppm = camera.scale / metres(latitude(camera.center[1]));
    const ray = camera.height / (2 * camera.distance);
    if (ppm > 1.5 && camera.sin > ray * camera.cos) {
      // Allow 32 displayed metres for relief, capped at half a screen.
      const lift = Math.min(32 * ppm, camera.height * .5);
      const extra = lift * (camera.sin-ray*camera.cos) / (camera.cos+ray*camera.sin) / camera.scale;
      for (const p of corners.slice(2)) {
        p[0] -= camera.yawSin*extra;
        p[1] -= camera.yawCos*extra;
      }
    }
    const xs = corners.map(p=>p[0]), ys = corners.map(p=>p[1]);
    const west=Math.min(...xs), south=Math.min(...ys), east=Math.max(...xs), north=Math.max(...ys);
    if (west >= 180 || east <= -180 || north <= -edge || south >= edge) return [];
    // Lock the grid to the world, not to the mouse. Coarser levels cover wide
    // windows and the enlarged far side of the perspective footprint.
    const desired = clamp(Math.min(camera.width, camera.height) * .78, 380, 920);
    let level = clamp(Math.round(Math.log2(360 * camera.scale / desired)), 0, 20);
    for (; level >= 0; level--) {
      const n = 2 ** level, side = 360 / n, tiles = [];
      const col = v => clamp(Math.floor((180 + v) / side), 0, n - 1);
      const x0 = col(west), x1 = col(east), y0 = col(south), y1 = col(north);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > LIMIT * 3) continue;
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const x = -180 + i * side, y = -180 + j * side;
        const lo = Math.max(y, -edge), hi = Math.min(y + side, edge);
        if (hi <= lo) continue;
        // Reject bounding-box corners outside the actual camera trapezoid.
        const vertices = [[x,lo],[x+side,lo],[x+side,hi],[x,hi]];
        if (corners.some(([ax,ay], k) => {
          const [bx,by] = corners[(k+1)%4];
          return vertices.every(([vx,vy]) => (bx-ax)*(vy-ay)-(by-ay)*(vx-ax) > 0);
        })) continue;
        const cx = x + side / 2, cy = (lo + hi) / 2;
        const range = (cx-camera.center[0])*camera.yawSin+(cy-camera.center[1])*camera.yawCos;
        const near = (range - side * .71) * camera.scale < camera.height * .25;
        const size = near && side * camera.scale >= 300 ? 129 : 65;
        const key = [level,i,j,size].join('/');
        const bounds = [x, Math.max(-85, latitude(lo)), x + side, Math.min(85, latitude(hi))];
        tiles.push({key, level, i, j, bounds, size, distance: Math.hypot(cx-camera.center[0], cy-camera.center[1])});
      }
      if (tiles.length <= LIMIT) return tiles.sort((a,b) => a.distance - b.distance);
    }
    return [];
  }
  // Use the same geographic grid for a depth transect, even in 2D. Only
  // request cells that actually contain a sample, avoiding a large rectangle
  // for a long diagonal or winding route.
  function along(samples,limit=20) {
    for(let level=15;level>=0;level--){
      const tiles=new Map(),side=360/2**level;
      const index=n=>clamp(Math.floor((n+180)/side),0,2**level-1);
      for(const sample of samples){
        const [lon,lat]=sample.coord;
        const i=index(lon),j=index(mercator(lat)),x=i*side-180,y=j*side-180;
        const key=[level,i,j,65].join('/');
        if(!tiles.has(key)){
          const bounds=[x,Math.max(-85,latitude(y)),x+side,Math.min(85,latitude(y+side))];
          tiles.set(key,{key,bounds,level,i,j,size:65,samples:[]});
        }
        tiles.get(key).samples.push(sample);
        if(tiles.size>limit)break;
      }
      if(tiles.size<=limit)return [...tiles.values()];
    }
    return [];
  }
  function valid(grid) {
    const {bounds:b, width:w, height:h, elevations_m:a} = grid;
    return Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) &&
      b[0] < b[2] && b[1] < b[3] && Number.isInteger(w) && Number.isInteger(h) &&
      w >= 2 && h >= 2 && w <= 129 && h <= 129 && Array.isArray(a) &&
      a.length === w*h && a.every(z => z === null || Number.isFinite(z));
  }
  function sample(grid, lon, lat) {
    const {bounds:b,width:w,height:h,elevations_m:data} = grid;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return null;
    const px = (lon-b[0])/(b[2]-b[0])*(w-1), py = (b[3]-lat)/(b[3]-b[1])*(h-1);
    const x = Math.min(w-2,Math.floor(px)), y = Math.min(h-2,Math.floor(py));
    const a=px-x, d=py-y, n=y*w+x;
    let sum=0;
    for (const [k,v] of [[n,(1-a)*(1-d)],[n+1,a*(1-d)],[n+w,(1-a)*d],[n+w+1,a*d]]) {
      if (v <= 1e-10) continue;
      if (data[k] == null) return null;
      sum += v * data[k];
    }
    return sum;
  }
  // The gutter contributes to the slope at a tile's edge. Use precisely
  // the same ordered set of polygons for cache validation and painting.
  function maskInputs(features,bounds,size){
    const [west,south,east,north]=bounds,polygons=[];
    const top=mercator(north), bottom=mercator(south);
    const pad=20, length=size+pad*2, sx=size/(east-west), sy=size/(top-bottom);
    for(const f of features) {
      if(f.kind!=='polygon') continue;
      const land=f.type>=0x10100 && f.type<=0x10102;
      const water=f.type>=0x10300 && f.type<=0x10308;
      if(!land&&!water) continue;
      if(!f.extents) {
        let w=Infinity,s=Infinity,e=-Infinity,n=-Infinity;
        for(const [x,y] of f.projected){w=Math.min(x,w);e=Math.max(x,e);s=Math.min(y,s);n=Math.max(y,n)}
        f.extents=[w,s,e,n];
      }
      const b=f.extents;
      if(b[2]<west-pad/sx||b[0]>east+pad/sx||b[3]<bottom-pad/sy||b[1]>top+pad/sy)continue;
      polygons.push(f);
    }
    return {polygons,west,top,pad,length,sx,sy};
  }
  function sameMask(previous,current,bounds,size){
    if(previous===current)return true;
    if(!previous||!current)return false;
    const a=maskInputs(previous,bounds,size).polygons;
    const b=maskInputs(current,bounds,size).polygons;
    if(a.length!==b.length)return false;
    for(let i=0;i<a.length;i++){
      if(a[i]===b[i])continue;
      const p=a[i].projected,q=b[i].projected;
      if(a[i].type!==b[i].type||p.length!==q.length)return false;
      for(let j=0;j<p.length;j++){
        if(p[j][0]!==q[j][0]||p[j][1]!==q[j][1])return false;
      }
    }
    return true;
  }
  // Rasterise the decoded areas at much higher resolution than the height
  // grid. A single tiny island can lie entirely inside a submerged triangle.
  function mask(features,bounds,size){
    const {polygons,west,top,pad,length,sx,sy}=maskInputs(features,bounds,size);
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=length;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='rgb(0,0,0)';ctx.fillRect(0,0,length,length);
    for(const f of polygons){
      const land=f.type>=0x10100&&f.type<=0x10102;
      ctx.fillStyle=land?'rgb(255,0,0)':f.type===0x10301?'rgb(128,0,0)':'rgb(0,'+((f.type-0x10300)*28)+',0)';
      ctx.beginPath();
      for(const [x,y] of f.projected)ctx.lineTo(pad+(x-west)*sx,pad+(top-y)*sy);
      ctx.closePath();
      // Adjoining chart subdivisions have shared edges. Fractional canvas
      // coverage along those edges must not masquerade as a narrow channel.
      if(land){
        ctx.lineWidth=1.3;ctx.lineJoin='round';ctx.strokeStyle=ctx.fillStyle;
        ctx.stroke();
      }
      ctx.fill();
    }
    const pixels=ctx.getImageData(0,0,length,length).data;
    function at(u,v) {
      const x=clamp(Math.floor(pad+size*u),0,length-1), y=clamp(Math.floor(pad+size*v),0,length-1);
      return pixels[4*(y*length+x)];
    }
    // A one-cell strip meets the chart plane at the vector shoreline. This
    // avoids vertical walls and stops a DEM mismatch from moving small rocks.
    function side(u,v,radius) {
      const center=at(u,v);
      if(center>32&&center<223)return 0;
      const land=center>=223;
      for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++) {
        const value=at(u+i*radius,v+j*radius);
        if(land?value<223:value>32)return 0;
      }
      // Ease into the shoreline rather than creating a saw-tooth vertical
      // cliff when chart and DEM have different native horizontal accuracy.
      let same=0;
      for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
        if(Math.abs(i)<2 && Math.abs(j)<2)continue;
        const value=at(u+i*radius*1.35,v+j*radius*1.35);
        if(land?value>=223:value<=32)same++;
      }
      const factor=Math.max(.1,(same-8)/8);
      return land?factor:-factor;
    }
    return {canvas,at,side,pad:pad/length,span:size/length};
  }
  return {plan,along,valid,sample,mask,sameMask,metres,mercator,latitude,LIMIT};
})();
if(typeof module!=='undefined')module.exports=TerrainGrid;
