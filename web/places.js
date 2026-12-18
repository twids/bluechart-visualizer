/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartPlaces=(()=>{
 const MAX_HISTORY=12,MAX_LABEL=120,MAX_NOTE=1000;
 const STORAGE_KEY='bluechart.places.v1',HISTORY_KEY='bluechart.history.v1';
 function fail(code){throw Object.assign(new Error(code),{code})}
 function validPoint(p){
  return Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Math.abs(p[0])<=180&&
   Number.isFinite(p[1])&&Math.abs(p[1])<=85;
 }
 function format(p){
  if(!validPoint(p))fail('invalidPlace');
  const [lon,lat]=p;
  return `${Math.abs(lat).toFixed(5)}° ${lat<0?'S':'N'}, ${Math.abs(lon).toFixed(5)}° ${lon<0?'W':'E'}`;
 }

 // Degrees may be signed or use a hemisphere. Only the smallest unit
 // present may have a fractional part.
 const angle=/^([NSEWÖV])?\s*([+-]?)(\d{1,3}(?:[.,]\d+)?)(?:\s*°(?:\s*(\d{1,2}(?:[.,]\d+)?)\s*['′](?:\s*(\d{1,2}(?:[.,]\d+)?)\s*["″])?)?)?\s*([NSEWÖV])?$/;
 function axis(text,latitude){
  const match=angle.exec(text);
  if(!match)return null;
  const [,prefix,sign,deg,min,sec,suffix]=match,hemisphere=prefix||suffix;
  if((prefix&&suffix)||(hemisphere&&(sign||!(latitude?'NS':'EWÖV').includes(hemisphere))))return null;
  if((min&&/[.,]/.test(deg))||(sec&&/[.,]/.test(min)))return null;
  const number=unit=>unit?Number(unit.replace(',','.')):0;
  const d=number(deg),m=number(min),s=number(sec),limit=latitude?85:180;
  if(m>=60||s>=60||d>limit||(d===limit&&(m||s)))return null;
  // Do not round a fractional excess back to the exact chart boundary.
  const [whole,fraction='']=deg.split(/[.,]/);
  if(Number(whole)===limit&&/[1-9]/.test(fraction))return null;
  const magnitude=d+m/60+s/3600;
  const negative=sign==='-'||hemisphere==='S'||hemisphere==='W'||hemisphere==='V';
  return {value:negative&&magnitude?-magnitude:magnitude,marked:!!hemisphere};
 }
 function parse(text){
  if(typeof text!=='string'||text.length>128)return null;
  const input=text.trim().toUpperCase().replace(/\s+/g,' ').replaceAll('−','-').replaceAll('º','°')
   .replaceAll('’','′').replaceAll('”','″')
   .replace(/([NS])(?=\d)/g,'$1 ').replace(/([\d°′'″"])(?=[EWÖV])/g,'$1 ');
  // One unspaced comma may be a decimal mark. With two such commas
  // there is no reliable way to tell which one separates the axes.
  if(/^[-+]?\d+,\d+(?:,\d+)?$/.test(input))return null;
  let point=null;
  // Try separator positions instead of replacing all commas indiscriminately.
  // Accept exactly one complete latitude-first interpretation.
  for(let i=1;i<input.length-1;i++){
   if(!' ,;'.includes(input[i]))continue;
   const left=input.slice(0,i).trim(),right=input.slice(i+1).trim();
   const lat=axis(left,true),lon=axis(right,false);
   if(!lat||!lon||lat.marked!==lon.marked)continue;
   if(input[i]===' '&&!lat.marked&&left.includes('°')!==right.includes('°'))continue;
   if(point)return null;
   point=[lon.value,lat.value];
  }
  return point;
 }

 function place(input){
  const {label,coordinates,chart_id=''}=input??{};
  if(typeof label!=='string'||!label.trim()||label.trim().length>MAX_LABEL||
     typeof chart_id!=='string'||!validPoint(coordinates))fail('invalidPlace');
  // Whitelist only the selection. Search bounds, photos and other chart
  // response data are neither needed nor stored locally.
  return {label:label.trim(),coordinates:[...coordinates],chart_id};
 }
 function marker(input){
  const selected=place(input),{id,note=''}=input;
  if(typeof id!=='string'||!/^[0-9a-f]{32}$/.test(id)||typeof note!=='string'||note.length>MAX_NOTE)fail('invalidPlace');
  return {...selected,id,note};
 }
 function library(storage){
  const backend=()=>storage??globalThis.localStorage;
  function read(key){
   let raw;
   try{raw=backend().getItem(key)}catch{fail('storageUnavailable')}
   if(raw===null)return [];
   try{
    const items=JSON.parse(raw);
    if(key===HISTORY_KEY){
     if(items.length>MAX_HISTORY)fail('storageCorrupt');
     return items.map(place);
    }
    const entries=items.map(marker);
    if(new Set(entries.map(p=>p.id)).size!==entries.length)fail('storageCorrupt');
    return entries;
   }catch{fail('storageCorrupt')}
  }
  function write(key,entries){
   try{backend().setItem(key,JSON.stringify(entries))}
   catch(e){fail(e?.name==='QuotaExceededError'?'storageFull':'storageUnavailable')}
  }
  const history=()=>read(HISTORY_KEY),list=()=>read(STORAGE_KEY);
  function recent(input){
   const item=place(input),[lon,lat]=item.coordinates;
   const rest=history().filter(p=>p.chart_id!==item.chart_id||p.label!==item.label||
    p.coordinates[0]!==lon||p.coordinates[1]!==lat);
   write(HISTORY_KEY,[item,...rest].slice(0,MAX_HISTORY));
   return item;
  }
  function clearHistory(){
   try{backend().removeItem(HISTORY_KEY)}catch{fail('storageUnavailable')}
  }
  function save(input){
   const entries=list();
   let id=input?.id;
   if(id==null){
    id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    if(entries.some(p=>p.id===id))fail('storageUnavailable');
   }else if(!entries.some(p=>p.id===id))fail('placeMissing');
   const saved=marker({...input,id});
   write(STORAGE_KEY,[saved,...entries.filter(p=>p.id!==id)]);
   return saved;
  }
  function remove(id){
   const entries=list(),rest=entries.filter(p=>p.id!==id);
   if(entries.length===rest.length)return false;
   write(STORAGE_KEY,rest);
   return true;
  }
  return {history,recent,clearHistory,list,save,remove};
 }
 return {parse,format,library,MAX_HISTORY,MAX_LABEL,MAX_NOTE,STORAGE_KEY,HISTORY_KEY};
})();
if(typeof module==='object'&&module.exports)module.exports=ChartPlaces;
