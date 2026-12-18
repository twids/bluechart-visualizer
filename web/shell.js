/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartShell = (() => {
  const paths = {
    tools:'M3 15 15 3l6 6L9 21zM7 11l2 2m1-5 3 3m0-6 2 2M4 20l-1 1',
    star:'M12 2 15 8.5 22 9.5 17 14.5 18.2 22 12 18.4 5.8 22 7 14.5 2 9.5 9 8.5z',
    layers:'M2 7 12 2l10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
    route:'M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M8 5h9a3.5 3.5 0 1 1 0 7H7a3.5 3.5 0 1 0 0 7h9',
    camera:'M3 6h4l2-3h6l2 3h4q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V7q0-1 1-1 M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M11 11h1v6h1 M12 7v.25',
    search:'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 1 1 15 0 M16 16l5 5',
    close:'M6 6l12 12M18 6 6 18', plus:'M4 12h16M12 4v16', minus:'M4 12h16',
    moon:'M20.7 14.8A9.2 9.2 0 0 1 9.2 3.3a9.2 9.2 0 1 0 11.5 11.5Z',
    sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
    tune:'M3 5h4m4 0h10M3 12h11m4 0h3M3 19h4m4 0h10M11 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M11 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    fit:'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 8h8v8H8z',
    home:'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
    expand:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
    shrink:'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
    locate:'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M12 1v4m0 14v4M1 12h4m14 0h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0'
  };
  function icon(el,key) {
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',paths[key]);
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.append(path);
    el.querySelector('svg')?.remove();
    el.prepend(svg);
  }
  function create({redraw, closeResults}){
    const $=id=>document.getElementById(id);
    const root=document.documentElement,body=document.body;
    const narrow=matchMedia('(max-width: 760px), (max-height: 490px)');
    const tabs=[...document.querySelectorAll('.rail [data-panel]')];
    const pane=$('sidebar'),scroll=pane.querySelector('.panel-scroll');
    document.querySelectorAll('button[data-icon]').forEach(el=>icon(el,el.dataset.icon));
    let selected='layers';
    function select(name,open=true){
      if(open&&body.classList.contains('map-only'))exit();
      if(name!=='search')closeResults();
      selected=name;
      body.dataset.panel=name;
      for(const tab of tabs){
        const current=tab.dataset.panel===name;
        $(tab.getAttribute('aria-controls')).hidden=!current;
        tab.setAttribute('aria-expanded',String(open&&current));
      }
      body.classList.toggle('panel-open',open);
      pane.hidden=!open;
      if(open){
        scroll.scrollTop=0;
        pane.style.removeProperty('--sheet-height');
        if(narrow.matches)settings(false);
      }
    }
    function close(){select(selected,false)}
    function onMap(){if(narrow.matches&&!pane.hidden)close()}
    tabs.forEach(tab=>tab.addEventListener('click',()=>select(tab.dataset.panel,
      pane.hidden||selected!==tab.dataset.panel)));
    $('close-panel').onclick=()=>{
      const tab=tabs.find(t=>t.dataset.panel===selected);
      close();(tab||$('place-query')).focus({preventScroll:true});
    };
    select('layers',!narrow.matches);
    narrow.addEventListener('change',()=>select(selected,!narrow.matches));
    const grip=$('sheet-handle');
    let drag=null;
    const setHeight=px=>pane.style.setProperty('--sheet-height',
      Math.min(window.innerHeight*.8,Math.max(108,px))+'px');
    grip.onpointerdown=e=>{
      grip.setPointerCapture(e.pointerId);
      drag={y:e.clientY,h:pane.offsetHeight,moved:false};
    };
    grip.onpointermove=e=>{
      if(!drag)return;
      if(Math.abs(drag.y-e.clientY)>4)drag.moved=true;
      if(drag.moved)setHeight(drag.h+drag.y-e.clientY);
    };
    grip.onpointerup=e=>{
      if(drag?.moved&&drag.h+drag.y-e.clientY<105)close();
    };
    grip.onpointercancel=()=>{drag=null};
    grip.onclick=e=>{
      if(e.detail===0||!drag?.moved)setHeight(window.innerHeight*(pane.offsetHeight<window.innerHeight*.55 ? .75 : .36));
      drag=null;
    };
    function settings(open){
      $('view-settings').hidden=!open;
      $('view-options').setAttribute('aria-expanded',String(open));
      if(open)onMap();
    }
    $('view-options').onclick=()=>settings($('view-settings').hidden);
    $('close-view').onclick=()=>settings(false);
    function perspective(is3D){
      $('view-2d').setAttribute('aria-pressed',String(!is3D));
      for(const id of ['view-options','modes','terrain-status'])$(id).hidden=!is3D;
      if(!is3D)settings(false);
    }
    function theme(dark){
      root.dataset.theme=dark?'dark':'light';
      $('theme').setAttribute('aria-pressed',String(dark));
      icon($('theme'),dark?'sun':'moon');
    }
    let initial=false;
    try{initial=localStorage.getItem('bluechart.theme')==='dark'}catch{}
    theme(initial);
    $('theme').onclick=()=>{
      theme(root.dataset.theme!=='dark');
      try{localStorage.setItem('bluechart.theme',root.dataset.theme)}catch{}
      redraw();
    };
    function focusMode(on){
      body.classList.toggle('map-only',on);
      $('exit-fullscreen').hidden=!on;
      (on?$('exit-fullscreen'):$('fullscreen')).focus({preventScroll:true});
    }
    $('fullscreen').onclick=async()=>{
      focusMode(true);
      try{await root.requestFullscreen?.()}catch{/* CSS mode works without browser permission. */}
    };
    function exit(){
      focusMode(false);
      if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    }
    $('exit-fullscreen').onclick=exit;
    document.addEventListener('fullscreenchange',()=>{
      if(!document.fullscreenElement&&body.classList.contains('map-only'))focusMode(false);
    });
    document.addEventListener('keydown',e=>{
      if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog[open]'))return;
      if(!$('view-settings').hidden)settings(false);
      else if(body.classList.contains('map-only'))exit();
      else if(narrow.matches)onMap();
    });
    $('chart').addEventListener('pointerdown',()=>{settings(false);onMap()});
    return {select,close,onMap,perspective,get mobile(){return narrow.matches},get current(){return pane.hidden?null:selected}};
  }
  return {create,icon};
})();
