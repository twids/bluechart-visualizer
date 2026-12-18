/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartVoyages=(()=>{
 const routing=typeof module==='object'&&module.exports?require('./routing.js'):ChartRouting;
 const MAX_POINTS=2000,MAX_BYTES=2*1024*1024,MAX_NAME=100;
 const STORAGE_KEY='bluechart.voyages.v1';
 const GPX_11='http://www.topografix.com/GPX/1/1',GPX_10='http://www.topografix.com/GPX/1/0';
 function fail(code){throw Object.assign(new Error(code),{code})}
 function checkCoords(coords,min){
  if(!Array.isArray(coords)||coords.length<min)fail('noRoutes');
  if(coords.length>MAX_POINTS)fail('tooManyPoints');
  for(const p of coords){
   if(!Array.isArray(p)||p.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||
    Math.abs(p[0])>180||Math.abs(p[1])>85)fail('invalidPoint');
  }
 }
 function routeName(value,required=false){
  if(typeof value!=='string')fail('invalidName');
  const name=value.trim().replace(/[\r\n\t]+/g,' ');
  if((required&&!name)||name.length>MAX_NAME||/[\x00-\x1f\ud800-\udfff\ufffe\uffff]/u.test(name))fail('invalidName');
  return name;
 }
 // Initial great-circle bearing, clockwise from true north. At antipodes
 // there is no unique course, just as at two coincident positions.
 function bearing(a,b){
  const rad=Math.PI/180,p=a[1]*rad,q=b[1]*rad,d=(b[0]-a[0])*rad;
  if(Math.abs(b[0]-a[0])===180&&a[1]===-b[1])return null;
  const east=Math.sin(d)*Math.cos(q);
  const north=Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(d);
  return (Math.atan2(east,north)/rad+360)%360;
 }
 function stats(coords,knots){
  checkCoords(coords,0);
  const minutes=nm=>{
   const value=Number.isFinite(knots)&&knots>0?60*nm/knots:null;
   return Number.isFinite(value)?value:null;
  };
  const legs=[];let total=0;
  for(let i=1;i<coords.length;i++){
   const a=coords[i-1],point=coords[i];
   // +180 and -180 are the same meridian, also for very short legs.
   const b=Math.abs(a[0]-point[0])===360?[a[0],point[1]]:point;
   const nm=routing.distanceNm(a,b);
   legs.push({from:i,to:i+1,nm,course:nm===0?null:bearing(a,b),minutes:minutes(nm)});
   total+=nm;
  }
  return {nm:total,minutes:minutes(total),legs};
 }

 // GPX coordinates are XML decimals. Preserve the shortest round-tripping
 // numeric representation, expanding exponent notation for tiny values.
 function decimal(n){
  const [digits,power]=Math.abs(n).toString().split('e-');
  if(!power)return String(n);
  return (n<0?'-':'')+'0.'+'0'.repeat(Number(power)-1)+digits.replace('.','');
 }
 function toGPX({name='',coords}){
  checkCoords(coords,2);
  const title=routeName(name).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const lines=['<?xml version="1.0" encoding="UTF-8"?>',
   `<gpx version="1.1" creator="BlueChart Visualizer" xmlns="${GPX_11}">`,'  <rte>'];
  if(title)lines.push(`    <name>${title}</name>`);
  for(const [lon,lat] of coords)lines.push(`    <rtept lat="${decimal(lat)}" lon="${decimal(lon)}"/>`);
  lines.push('  </rte>','</gpx>','');
  return lines.join('\n');
 }
 function coordinate(node,key){
  const raw=node.getAttribute(key);
  if(!raw||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw))fail('invalidPoint');
  const n=Number(raw),[whole,fraction='']=raw.split('.');
  // Catch decimals just outside the limits that round to exactly 180 or 85.
  if(Math.abs(Number(whole))===(key==='lon'?180:85)&&/[1-9]/.test(fraction))fail('invalidPoint');
  if(n===0&&/[1-9]/.test(raw))fail('invalidPoint');
  return n;
 }
 function fromGPX(text){
  if(typeof text!=='string')fail('invalidGPX');
  if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)fail('fileTooLarge');
  // Disallow external resources and entity declarations before parsing.
  if(/<!(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b/i.test(text))fail('invalidGPX');
  let doc;
  try{doc=new DOMParser().parseFromString(text,'application/xml')}catch{fail('invalidGPX')}
  const root=doc.documentElement,ns=root?.namespaceURI;
  if(root?.localName!=='gpx'||![null,GPX_10,GPX_11].includes(ns)||doc.doctype||
     doc.getElementsByTagNameNS('*','parsererror').length)fail('invalidGPX');
  const version=root.getAttribute('version');
  if(version!==null&&!['1.0','1.1'].includes(version))fail('invalidGPX');
  const children=(node,tag)=>Array.from(node.children).filter(el=>el.namespaceURI===ns&&el.localName===tag);
  function title(node){
   const names=children(node,'name');
   if(names.length>1||names[0]?.childElementCount)fail('invalidGPX');
   return routeName(names[0]?.textContent??'');
  }
  const result=[];let count=0;
  function read(node,tag,name){
   const points=children(node,tag);
   // Never silently bridge a misplaced or foreign-namespace route point.
   if(points.length!==node.getElementsByTagNameNS('*',tag).length)fail('invalidGPX');
   count+=points.length;
   if(count>MAX_POINTS)fail('tooManyPoints');
   const coords=points.map(p=>[coordinate(p,'lon'),coordinate(p,'lat')]);
   checkCoords(coords,0);
   if(coords.length>=2)result.push({name,coords});
  }
  for(const route of children(root,'rte'))read(route,'rtept',title(route));
  if(!result.length)for(const track of children(root,'trk')){
   const name=title(track),segments=children(track,'trkseg');
   segments.forEach((s,i)=>{
    const suffix=name&&segments.length>1?` (${i+1})`:'';
    read(s,'trkpt',routeName(name+suffix));
   });
  }
  if(!result.length)fail('noRoutes');
  return result;
 }

 function entry({id,name,coords,chart,knots}){
  checkCoords(coords,2);
  if(!Number.isFinite(knots)||knots<.1||knots>200)fail('invalidSpeed');
  if(typeof chart!=='string')fail('storageCorrupt');
  return {id,name:routeName(name,true),coords,chart,knots};
 }
 function library(storage){
  // Re-read before every mutation so other tabs' changes are included.
  // A damaged library must never be treated as an empty one on save.
  function list(){
   let raw;
   try{raw=(storage??globalThis.localStorage).getItem(STORAGE_KEY)}catch{fail('storageUnavailable')}
   if(raw===null)return [];
   try{
    const entries=JSON.parse(raw),ids=new Set();
    return entries.map(item=>{
     if(typeof item.id!=='string'||!/^[0-9a-f]{32}$/.test(item.id)||ids.has(item.id))fail('storageCorrupt');
     ids.add(item.id);
     return entry(item);
    });
   }catch{fail('storageCorrupt')}
  }
  function write(entries){
   try{(storage??globalThis.localStorage).setItem(STORAGE_KEY,JSON.stringify(entries))}
   catch(e){fail(e?.name==='QuotaExceededError'?'storageFull':'storageUnavailable')}
  }
  function save(route){
   // getRandomValues is available on local HTTP origins as well as HTTPS.
   const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
   const saved=entry({chart:'',...route,id}),entries=list();
   if(entries.some(item=>item.id===id))fail('storageUnavailable');
   write([saved,...entries]);
   return saved;
  }
  function remove(id){
   const entries=list(),i=entries.findIndex(item=>item.id===id);
   if(i<0)return false;
   entries.splice(i,1);write(entries);
   return true;
  }
  return {list,save,remove};
 }
 return {bearing,stats,toGPX,fromGPX,library,MAX_POINTS,MAX_BYTES,MAX_NAME,STORAGE_KEY};
})();
if(typeof module==='object'&&module.exports)module.exports=ChartVoyages;
