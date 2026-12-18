/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const RoutePanel = {create({restore,fit,show}) {
  const $=id=>document.getElementById(id);
  const {set,attr,t}=ChartI18n;
  const speed=$('route-speed'),name=$('route-name'),picker=$('route-file'),prompt=$('remove-saved');
  const db=ChartVoyages.library();
  const messages={
    invalidGPX:'Could not read the GPX file.',
    noRoutes:'The file needs a route or track with at least two points.',
    invalidPoint:'Invalid coordinates. Use longitude within ±180° and latitude within ±85°.',
    tooManyPoints:'A maximum of 2,000 points is supported.',
    fileTooLarge:'Choose a GPX file of at most 2 MiB.',
    invalidName:'Enter a route name of 1–100 characters.',
    invalidSpeed:'Enter a speed between 0.1 and 200 knots.',
    storageUnavailable:'Local storage is unavailable. Use GPX export to keep your route.',
    storageFull:'Browser storage is full. Export as GPX or remove an old route.',
    storageCorrupt:'Saved routes could not be read. They have been left untouched.'
  };
  let coords=[],chart='',legs=[],offset=0,imported=[],fileRequest=0,pending=null;
  const PAGE=25;
  const knots=()=>speed.validity.valid?speed.valueAsNumber:null;
  function notice(key='',values){
    $('voyage-notice').hidden=!key;
    set('voyage-notice',key,values);
  }
  function showError(e){notice(messages[e.code]||messages.invalidGPX)}
  function duration(minutes){
    if(minutes==null)return '—';
    const total=Math.round(minutes);
    return Math.floor(total/60)+':'+String(total%60).padStart(2,'0');
  }
  function renderLegs(){
    const table=$('route-leg-rows');
    table.replaceChildren();
    for(const leg of legs.slice(offset,offset+PAGE)){
      const tr=document.createElement('tr');
      const course=leg.course==null?'—':String(Math.round(leg.course)%360).padStart(3,'0')+'°';
      for(const value of [leg.from+'–'+leg.to,leg.nm.toFixed(2),course,duration(leg.minutes)]){
        const td=document.createElement('td');td.textContent=value;tr.append(td);
      }
      table.append(tr);
    }
    $('leg-pages').hidden=legs.length<=PAGE;
    $('legs-prev').disabled=!offset;
    $('legs-next').disabled=offset+PAGE>=legs.length;
    $('legs-page').textContent=(offset/PAGE+1)+' / '+Math.ceil(legs.length/PAGE);
  }
  function refresh(){
    let stats;
    const valid=coords.length>=2;
    if(valid){
      try{stats=ChartVoyages.stats(coords,knots())}catch(e){showError(e)}
    }
    legs=stats?.legs||[];
    $('route-time').hidden=!stats||!knots();
    $('route-legs').hidden=!legs.length;
    $('route-details').hidden=!valid;
    $('route-save').disabled=!stats||!knots();
    $('route-fit').disabled=!valid;
    $('route-export').disabled=!stats;
    if(!knots())set('route-totals',messages.invalidSpeed);
    else if(stats){
      const params={distance:stats.nm.toFixed(2),time:duration(stats.minutes),speed:knots()};
      set('route-totals','{distance} NM · {time} h at {speed} kn',params);
      set('route-time','{time} h at {speed} kn',params);
    }else set('route-totals','Choose at least two route points to see travel time.');
    if($('route-legs').open)renderLegs();
  }
  function update(points=[],source=''){
    if(coords!==points)offset=0;
    coords=points;chart=source;
    refresh();
  }
  function clear(){
    update();name.value='';notice();
  }
  function use(entry,fallback=''){
    restore(entry);
    name.value=entry.name||fallback;
    if(entry.knots)speed.value=String(entry.knots);
    refresh();
  }
  function list(){
    const root=$('route-library');
    root.replaceChildren();
    try{
      for(const entry of db.list()){
        const item=document.createElement('li'),open=document.createElement('button'),remove=document.createElement('button');
        open.type=remove.type='button';
        const info=document.createElement('small'),stats=ChartVoyages.stats(entry.coords,entry.knots);
        info.textContent=stats.nm.toFixed(2)+' NM · '+duration(stats.minutes)+' h · '+entry.knots+' kn';
        open.append(document.createTextNode(entry.name),info);
        open.onclick=()=>use(entry);
        remove.className='remove';remove.textContent='×';
        attr(remove,'aria-label','Delete route {name}',{name:entry.name});
        remove.onclick=()=>{
          pending=entry.id;prompt.returnValue='';$('remove-route-name').textContent=entry.name;
          prompt.showModal();
        };
        item.append(open,remove);root.append(item);
      }
    }catch(e){showError(e)}
  }
  prompt.onclose=()=>{
    if(prompt.returnValue==='remove'&&pending){
      try{db.remove(pending);notice('Saved route deleted.');list()}catch(e){showError(e)}
    }
    pending=null;
  };
  $('route-save-form').onsubmit=e=>{
    e.preventDefault();
    try{
      const entry=db.save({name:name.value,coords,chart,knots:knots()});
      notice('Saved “{name}” in this browser.',{name:entry.name});
      list();
    }catch(error){showError(error)}
  };
  window.addEventListener('storage',e=>{if(!e.key||e.key===ChartVoyages.STORAGE_KEY)list()});
  $('route-export').onclick=()=>{
    try{
      const xml=ChartVoyages.toGPX({name:name.value,coords});
      const blob=new Blob([xml],{type:'application/gpx+xml;charset=utf-8'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download=(name.value.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g,'-')||'route')+'.gpx';
      document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }catch(e){showError(e)}
  };
  $('route-import').onclick=()=>picker.click();
  picker.onchange=async()=>{
    const file=picker.files[0];picker.value='';
    if(!file)return;
    const req=++fileRequest;
    $('import-options').hidden=true;
    if(file.size>ChartVoyages.MAX_BYTES){notice(messages.fileTooLarge);return}
    try{
      const raw=await file.text();
      if(req!==fileRequest)return;
      imported=ChartVoyages.fromGPX(raw);
      const fallback=file.name.replace(/\.gpx$/i,'').slice(0,ChartVoyages.MAX_NAME);
      if(imported.length===1){use(imported[0],fallback);return}
      const choices=$('import-routes');choices.replaceChildren();
      imported.forEach((v,i)=>{
        const option=document.createElement('option');
        option.value=String(i);
        option.textContent=(v.name||fallback+' '+(i+1))+' · '+v.coords.length;
        choices.append(option);
      });
      $('import-options').hidden=false;
      notice('The GPX contains separate routes. Open one at a time.');
    }catch(e){if(req===fileRequest)showError(e)}
  };
  $('import-open').onclick=()=>{
    const route=imported[+$('import-routes').value];
    if(route)use(route);
  };
  $('route-legs').ontoggle=renderLegs;
  $('legs-prev').onclick=()=>{offset=Math.max(0,offset-PAGE);renderLegs()};
  $('legs-next').onclick=()=>{if(offset+PAGE<legs.length)offset+=PAGE;renderLegs()};
  $('route-fit').onclick=()=>fit(coords);
  $('route-details').onclick=()=>{show();$('route-plan').scrollIntoView({block:'nearest'})};
  speed.oninput=refresh;
  list();refresh();
  return {update,clear,knots,notice,defaultName:()=>t('Route')};
}};
