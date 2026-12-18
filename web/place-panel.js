/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const PlacePanel = {create({shell,screen,go,photos,hideMarker,chartName,currentChart,cancelPlot}) {
  const $=id=>document.getElementById(id);
  const {set,t,attr}=ChartI18n;
  const store=ChartPlaces.library(), pins=$('pin-markers'), card=$('place-card');
  const prompt=$('remove-pin'),form=$('pin-form'),map=$('map');
  let saved=[],selected=null,editing=null,removing=null,picking=false;
  const same=(a,b)=>a&&b&&Math.abs(a.coordinates[0]-b.coordinates[0])<1e-7&&Math.abs(a.coordinates[1]-b.coordinates[1])<1e-7;
  const messages={
    storageUnavailable:'Local storage is unavailable. Saved places and history need browser storage.',
    storageFull:'Browser storage is full. Remove an old place to save this one.',
    storageCorrupt:'Saved places could not be read. They have been left untouched.',
    invalidPlace:'Check the place name, coordinates and note.',
    placeMissing:'The saved place no longer exists.'
  };
  function notice(key=''){
    $('place-notice').hidden=!key;
    set('place-notice',key);
  }
  function report(e){notice(messages[e.code]||messages.invalidPlace)}
  function show(place,remember=true){
    if(!remember)hideMarker();
    const pinned=saved.find(item=>same(item,place));
    selected={...place,...pinned};
    card.hidden=false;$('place-copy-status').hidden=true;
    $('selected-name').textContent=selected.label;
    $('place-coordinates').textContent=ChartPlaces.format(selected.coordinates);
    $('place-source').textContent=[selected.description,selected.chart_title||chartName(selected.chart_id)].filter(Boolean).join(' · ');
    $('place-note').hidden=!selected.note;$('place-note').textContent=selected.note||'';
    $('place-photos').hidden=!selected.photos?.length;
    if(selected.photos?.length)set('place-photos','Photos ({n})',{n:selected.photos.length});
    set('place-save',pinned?'Edit place':'Save place');
    if(remember){
      try{store.recent(selected);historyList()}catch(e){report(e)}
    }
    draw();
  }
  function close(){card.hidden=true;selected=null;hideMarker();draw()}
  function setPicking(value){
    picking=value;
    $('pin-prompt').hidden=!value;
    $('pin-add').setAttribute('aria-pressed',String(value));
    map.classList.toggle('pinning',value);
  }
  function edit(entry){
    setPicking(false);
    shell.select('places');
    editing=entry;
    form.hidden=false;notice();
    $('pin-name').value=entry.label||'';
    $('pin-note').value=entry.note||'';
    $('pin-coordinates').textContent=ChartPlaces.format(entry.coordinates);
    $('pin-name').focus({preventScroll:true});$('pin-name').select();
    form.scrollIntoView({block:'nearest'});
  }
  function pin(coordinates){
    if(!coordinates?.every(Number.isFinite)||Math.abs(coordinates[0])>180||Math.abs(coordinates[1])>85)return;
    const here={coordinates,label:t('Dropped pin'),chart_id:currentChart()};
    edit(saved.find(p=>same(p,here))||here);
  }
  function row(p,recent=false){
    const li=document.createElement('li'),button=document.createElement('button');
    const info=document.createElement('small');
    button.type='button';
    info.textContent=p.note||ChartPlaces.format(p.coordinates);
    button.append(document.createTextNode(p.label),info);
    button.onclick=()=>go(p);
    li.append(button);
    if(!recent){
      const remove=document.createElement('button');
      remove.type='button';remove.textContent='×';remove.className='remove';
      attr(remove,'aria-label','Delete place {name}',{name:p.label});
      remove.onclick=()=>{
        removing=p;prompt.returnValue='';$('remove-pin-name').textContent=p.label;
        prompt.showModal();
      };
      li.append(remove);
    }
    return li;
  }
  function draw(){
    pins.hidden=!$('show-pins').checked||!saved.length;
    if(pins.hidden)return;
    const width=map.clientWidth,height=map.clientHeight;
    for(const node of pins.children){
      const p=node.place,[x,y]=screen(p.coordinates);
      node.hidden=!!same(p,selected)||!Number.isFinite(x+y)||x<0||y<0||x>width||y>height;
      if(!node.hidden){node.style.left=x+'px';node.style.top=y+'px'}
    }
  }
  function historyList(){
    const items=store.history();
    $('clear-history').hidden=!items.length;
    $('recent-places').replaceChildren(...items.map(p=>row(p,true)));
  }
  function refresh(){
    try{
      saved=store.list();
      $('saved-places').replaceChildren(...saved.map(p=>row(p)));
      pins.replaceChildren();
      for(const p of saved){
        const node=document.createElement('button');
        node.type='button';node.className='pin';node.place=p;node.title=p.label;node.setAttribute('aria-label',p.label);
        ChartShell.icon(node,'star');
        node.onclick=()=>go(p);
        pins.append(node);
      }
      draw();
    }catch(e){report(e)}
    try{historyList()}catch(e){report(e)}
  }
  prompt.onclose=()=>{
    if(prompt.returnValue==='remove'&&removing){
      try{
        store.remove(removing.id);
        if(removing.id===selected?.id)close();
        if(removing.id===editing?.id){editing=null;form.hidden=true}
        refresh();
      }catch(e){report(e)}
    }
    removing=null;
  };
  form.onsubmit=e=>{
    e.preventDefault();if(!editing)return;
    try{
      const item=store.save({id:editing.id,label:$('pin-name').value,coordinates:editing.coordinates,
        note:$('pin-note').value,chart_id:editing.chart_id||''});
      editing=null;form.hidden=true;refresh();notice('Place saved.');
      go(same(selected,item)?{...selected,...item}:item);
    }catch(error){report(error)}
  };
  $('pin-add').onclick=()=>{
    if(picking){setPicking(false);return}
    cancelPlot();close();form.hidden=true;setPicking(true);shell.onMap();
  };
  $('cancel-pin').onclick=()=>setPicking(false);
  $('pin-cancel').onclick=()=>{editing=null;form.hidden=true;notice()};
  $('close-place').onclick=close;
  $('place-save').onclick=()=>{if(selected)edit(selected)};
  $('place-photos').onclick=()=>{if(selected?.photos?.length)photos.openPhotos(selected.chart_id,selected.photos,$('place-photos'))};
  $('place-copy').onclick=async()=>{
    if(!selected)return;
    const [lon,lat]=selected.coordinates;
    try{
      await navigator.clipboard.writeText(lat.toFixed(6)+', '+lon.toFixed(6));
      set('place-copy-status','Coordinates copied.');
    }catch{set('place-copy-status','Copy the coordinates above.')}
    $('place-copy-status').hidden=false;
  };
  $('clear-history').onclick=()=>{try{store.clearHistory();historyList()}catch(e){report(e)}};
  $('show-pins').onchange=draw;
  window.addEventListener('storage',refresh);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&!e.defaultPrevented){
      if(picking)setPicking(false);
      else if(!card.hidden&&!form.hidden)return;
      else if(!card.hidden)close();
    }
  });
  refresh();
  return {draw,show,close,pin,cancel:()=>setPicking(false),get picking(){return picking}};
}};
