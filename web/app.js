/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const $ = id => document.getElementById(id);
const uiText=ChartI18n.set,uiAttr=ChartI18n.attr;
const canvas=$('chart'), ctx=canvas.getContext('2d');
const layers=Object.fromEntries([...document.querySelectorAll('[data-layer]')].map(e=>[e.dataset.layer,e.checked]));
const clientId=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
const project=([lon,lat])=>[lon,180/Math.PI*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))];
const unproject=([x,y])=>[x,360/Math.PI*Math.atan(Math.exp(y*Math.PI/180))-90];
let width=canvas.clientWidth||1,height=canvas.clientHeight||1,center=project([0,0]),scale=1,meta=null,features=[],speedAreas=[],experimentalSpeedAreas=[],timer,controller,sequence=0,drag=null;
let routePoints=[],routeResult=null,routePicking=false,routeMode='',routeRequest=0,routeController=null,routeReverse=false,contextPoint=null,depthRequest=0,depthController=null,depthTimer=null;
let boat=null;
// Flag automatic camera centres without keeping any positions alive. A
// resize or late chart refresh after stopping GPS must not publish the fix.
const gpsCenters=new WeakSet();
// Keep unrelated query parameters intact when sharing a view.
function readUrlView(){
 const p=new URLSearchParams(location.search),names=['lon','lat','scale'];
 if(!names.every(n=>p.has(n)&&p.get(n).trim()!==''))return null;
 const [lon,lat,zoom]=names.map(n=>Number(p.get(n))),tilt=Number(p.get('pitch')||0),rotation=Number(p.get('yaw')||0);
 if(![lon,lat,zoom,tilt,rotation].every(Number.isFinite)||Math.abs(lat)>=90||zoom<=0||zoom>1400000||tilt<0||tilt>60)return null;
 return {center:project([lon,lat]),scale:zoom,pitch:tilt,yaw:rotation,perspective:p.get('view')==='3d'};
}
function writeUrlView(){
 // Do not put a live position or movement history into a shared link.
 if(!viewReady||!meta||boat?.active||gpsCenters.has(center))return;
 const url=new URL(location.href),[lon,lat]=unproject(center);
 url.searchParams.set('lon',String(lon));url.searchParams.set('lat',String(lat));url.searchParams.set('scale',String(scale));
 url.searchParams.set('chart',selectedChart);url.searchParams.set('view',perspective?'3d':'2d');
 url.searchParams.set('pitch',String(pitch));url.searchParams.set('yaw',String(yaw));
 const terrain=terrainLayer.state();
 if(perspective){
  url.searchParams.set('mode',terrain.view);url.searchParams.set('landScale',terrain.exaggeration);url.searchParams.set('depthScale',terrain.bathymetry);
  url.searchParams.set('relief',terrain.relief?'1':'0');
 }else for(const id of ['mode','landScale','depthScale','relief'])url.searchParams.delete(id);
 history.replaceState(history.state,'',url);
}
const initialUrlView=readUrlView();
const hits=new ChartFeatures.HitIndex();
const photoLayer=ChartPhotos.create({map:$('map'),screen,getBounds:viewport});
const terrainLayer=ChartTerrain.create({redraw:()=>draw(),enabled:()=>perspective,getCamera:camera,saveView:writeUrlView});
let sortedAreas=[], areaSource=null;
let rendered=null,frame=null,viewReady=false;
let pitch=0,yaw=0,perspective=false,projection=null;
if(initialUrlView?.perspective){
 const p=new URLSearchParams(location.search);
 terrainLayer.configure({view:p.get('mode'),exaggeration:Number(p.get('landScale')),bathymetry:Number(p.get('depthScale')),relief:p.get('relief')!=='0'});
}
// Bound the text and line overlay. WebGL antialiases the terrain separately.
function canvasRatio(){const d=window.devicePixelRatio||1;return Math.min(d,Math.max(1,Math.sqrt(10000000/(width*height))))}
function resizeCanvas(){const d=canvasRatio(),w=Math.round(width*d),h=Math.round(height*d);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;rendered=null}}
let selectedChart='',catalog=[],metadataSequence=0,selectedOverlays=new Set();
let searchTimer,searchController,searchSequence=0,searchResults=[],searchActive=-1,searchPlace=null,searchMode="instant",searchMessage="";
const searchInput=$('place-query'),searchList=$('search-results');
// Only keep complete, successful responses in this tab, keyed by chart and
// exact query. Results can change while a search index is being built.
const recentSearches=new Map();
const shell=ChartShell.create({redraw:()=>draw(),closeResults});
const searchMarker=document.createElement('div');searchMarker.id='search-marker';searchMarker.hidden=true;$('map').append(searchMarker);
const placePanel=PlacePanel.create({shell,screen,go:item=>chooseResult(-1,item),photos:photoLayer,
 hideMarker(){searchPlace=null;positionSearchMarker()},
 chartName:id=>catalog.find(c=>c.id===id)?.title||'',
 currentChart:()=>visibleChart||selectedChart,
 cancelPlot(){boat.pause();pausePlot();measure.finish();profile.close();$('route-context').hidden=true;}
});
const profile=ChartProfile.create({
 terrain:terrainLayer,screen,
 onOpen(){boat.pause();flight.stop();pausePlot();shell.onMap();placePanel.close();placePanel.cancel();measure.finish();$('tooltip').hidden=true},
 locate(point){
  // Keep the focus in the unobstructed part of the map above the graph.
  const y=($('profile').getBoundingClientRect().top-canvas.getBoundingClientRect().top)/2;
  const ground=camera().ground(width/2,y);
  center=project(point).map((v,i)=>v+center[i]-ground[i]);
  viewReady=true;draw();schedule(0)
 }
});
const measure=ChartMeasure.create({
 shell,project,redraw:()=>draw(),
 onStart(){boat.pause();pausePlot();placePanel.close();placePanel.cancel();profile.close();$('tooltip').hidden=true;$('route-context').hidden=true}
});
const compare=ChartCompare.create({
 shell,clientId,project,sort:sortAreas,redraw:()=>draw(),
 open2D(){boat.pause();placePanel.close();placePanel.cancel();measure.finish();profile.close();perspective=false;setPerspective()}
});
const imagery=ChartImagery.create({
 redraw:()=>draw(),project,
 state:()=>({perspective,bottom:terrainLayer.state().view==='seabed',compare:compare.active,relief:terrainLayer.ready}),
 view:()=>[visibleChart,viewport(),detailBits(),scale]
});
const ahead=ChartAhead.create({
 clientId,terrain:terrainLayer,paint:paintLeadingEdge,
 busy:()=>flight.active||compare.active||$('terrain-status').getAttribute('aria-busy')==='true'||
   $('imagery-status').getAttribute('aria-busy')==='true'||$('chart').getAttribute('aria-busy')==='true'
});
const flight=ChartFlight.create({
 camera,project,
 onEnter(){
  // Never confuse the simulated route marker with a live vessel.
  if(boat.active)boat.stop();
  const initial={center:[...center],scale,pitch,yaw,perspective,tilt:$('pitch').value,terrain:terrainLayer.state()};
  if(gpsCenters.has(center))gpsCenters.add(initial.center);
  pausePlot();shell.onMap();profile.close();placePanel.close();placePanel.cancel();measure.finish();compare.stop();
  $('view-settings').hidden=true;$('view-options').setAttribute('aria-expanded','false');
  terrainLayer.configure({...initial.terrain,view:'surface',relief:true});
  perspective=true;$('pitch').value='53';setPerspective();return initial;
 },
 apply(pose){center=pose.center;scale=pose.scale;yaw=pose.yaw;draw()},
 onPause(){draw();schedule(0)},
 refresh(){clearTimeout(timer);writeUrlView();load()},
 ready(){return $('map-loading').hidden&&$('terrain-status').getAttribute('aria-busy')!=='true'},
 onExit(initial){
  if(initial){
   center=initial.center;scale=initial.scale;yaw=initial.yaw;perspective=initial.perspective;
   $('pitch').value=initial.tilt;terrainLayer.configure(initial.terrain);
  }
  setPerspective();
 }
});
function hitAt(x,y){return (compare.right(x,width)?compare.hits:hits).pick(x,y)}
function positionSearchMarker(){
 if(!searchPlace){searchMarker.hidden=true;return}
 const [x,y]=screen(searchPlace.coordinates);searchMarker.hidden=!Number.isFinite(x+y)||x<0||x>width||y<0||y>height;
 searchMarker.style.left=`${x}px`;searchMarker.style.top=`${y}px`;
}
// GPS fixes stay in the current tab. Map reads use the normal viewport API.
// Repaint the position on each fix, but only fetch a new map when the
// accumulated change matters. Small turns must not constantly restart DEM.
let chartRead=null,chartReadTime=0,boatTimer;
boat=ChartBoat.create({
 camera,project,coverage:()=>meta?.coverage_bbox,
 beforeFollow(){
  flight.stop(false);profile.close();measure.finish();placePanel.cancel();placePanel.close();
  pausePlot();compare.stop();shell.onMap();$('route-context').hidden=true;
  if(!$('route-info').hidden)collapseRoute(true);
 },
 apply(next,zoom,angle,full,delay){
  center=[...next];gpsCenters.add(center);scale=zoom;yaw=angle;viewReady=true;
  if(delay)preview();else draw(full);
 },
 refresh(force,delay){
  if(!meta)return;
  clearTimeout(boatTimer);
  if(!force&&chartRead){
   const elapsed=performance.now()-chartReadTime;
   const shift=Math.hypot(center[0]-chartRead.center[0],center[1]-chartRead.center[1])*scale;
   const rotation=Math.abs(ChartBoat.turn(chartRead.yaw,yaw));
   if(shift<1&&rotation<.005)return;
   const size=Math.min(width,height);
   const interval=shift>=size*.2||rotation>=.25?0:shift>=Math.max(5,size*.018)||rotation>=.045?750:4000;
   if(elapsed<interval){
    // Keep the current read alive. A last fix still gets a final chart
    // refresh even when the phone stops reporting after coming to rest.
    boatTimer=setTimeout(()=>{if(boat.locked&&!document.hidden)schedule(0)},interval-elapsed);
    return;
   }
  }
  schedule(delay);
 }
});
function hideSuggestions(){ $('search-suggestions').hidden=true;searchInput.setAttribute('aria-expanded','false');searchInput.removeAttribute('aria-activedescendant');searchActive=-1 }
function closeResults(){ $('search-panel').hidden=true;$('chart-settings').hidden=false;searchMode='instant' }
function dismissResults(){hideSuggestions();searchResults=[];searchActive=-1;searchList.replaceChildren();searchList.hidden=true;searchInput.setAttribute('aria-expanded','false');searchInput.removeAttribute('aria-activedescendant')}
function cancelSearch(){clearTimeout(searchTimer);++searchSequence;searchController?.abort();searchInput.setAttribute('aria-busy','false')}
function clearSearch(){cancelSearch();dismissResults();if(searchMode==='full')shell.select('layers',!shell.mobile&&!!shell.current);closeResults();placePanel.close();placePanel.cancel();$('full-search-results').replaceChildren();searchInput.value='';searchPlace=null;positionSearchMarker();uiText($('search-status'),'Enter a place name. One or two characters match exact names.')}
function activateResult(index){
 searchActive=index;
 [...searchList.children].forEach((node,i)=>node.setAttribute('aria-selected',String(i===index)));
 const node=searchList.children[index];if(node){searchInput.setAttribute('aria-activedescendant',node.id);node.scrollIntoView({block:'nearest'})}
}
function chooseResult(index,place=searchResults[index]){
 if(!place||!meta)return;
 cancelSearch();searchPlace=place;searchInput.value=place.label;searchMarker.textContent=place.label;if(searchMode==='instant')dismissResults();else{hideSuggestions();[...$('full-search-results').children].forEach((li,i)=>li.querySelector('button').setAttribute('aria-current',String(i===index)))}
 placePanel.cancel();placePanel.show(place);
 const b=place.bounds||[...place.coordinates,...place.coordinates],dx=Math.max(.025,b[2]-b[0]),dy=Math.max(.015,b[3]-b[1]);
 const [lon,lat]=place.coordinates;
 fitBounds([Math.max(-180,lon-dx*.6),Math.max(-85,lat-dy*.6),Math.min(180,lon+dx*.6),Math.min(85,lat+dy*.6)]);
 uiText('search-status',place.photos?.length?'Selected {label} · {title} · {n} aerial photos available at camera markers':'Selected {label} · {title}',{label:place.label,title:place.chart_title||ChartI18n.t('Saved places'),n:place.photos?.length});
 shell.onMap();canvas.focus({preventScroll:true});
}
function showMatches(request,text,data){
 searchResults=data.results;
 searchMessage=[searchResults.length?`${searchResults.length} results${searchResults.length===20?' (first 20)':''}.`:'No matching places.',...(data.warnings||[])].join(' ');
 renderSearchResults(request,text);
}
async function searchPlaces(request,text,chart,typing=false){
 if(request!==searchSequence)return;
 const coordinates=ChartPlaces.parse(text);
 if(coordinates){
   searchResults=[{coordinates,label:ChartPlaces.format(coordinates),chart_title:'WGS 84',chart_id:visibleChart||selectedChart}];
   searchMessage='Coordinates · WGS 84';renderSearchResults(request,text);return;
 }
 const key=JSON.stringify([chart,text]),cached=recentSearches.get(key);
 if(cached){
  recentSearches.delete(key);
  if(cached.until>performance.now()){
   recentSearches.set(key,cached);
   showMatches(request,text,cached.data);
   return;
  }
 }
 if(typing){
  uiText('search-status','');
  searchTimer=setTimeout(()=>searchPlaces(request,text,chart),120);
  return;
 }
 searchController=new AbortController();searchInput.setAttribute('aria-busy','true');
 const hint=setTimeout(()=>{if(request===searchSequence)uiText('search-status','Searching chart names…')},150);
 try{
  const response=await fetch(`/api/search?chart=${encodeURIComponent(chart)}&q=${encodeURIComponent(text)}`,{signal:searchController.signal});
  const data=await response.json();if(request!==searchSequence)return;if(!response.ok)throw Error(data.error||'Search failed');
  if(!data.warnings?.length&&Array.isArray(data.results)){
   recentSearches.set(key,{data,until:performance.now()+120000});
   if(recentSearches.size>32)recentSearches.delete(recentSearches.keys().next().value);
  }
  if(data.warnings?.some(w=>w.includes('Search index unavailable')))updateBuildStatus(2000);
  showMatches(request,text,data);
 }catch(e){if(request!==searchSequence||e.name==='AbortError')return;dismissResults();searchMessage=`Could not search: ${e.message}`;uiText($('search-status'),searchMessage);if(searchMode==='full'){uiText($('results-summary'),searchMessage);$('full-search-results').replaceChildren()}}
 finally{clearTimeout(hint);if(request===searchSequence)searchInput.setAttribute('aria-busy','false')}
}
function renderSearchResults(request,text){
 searchActive=-1;searchInput.removeAttribute('aria-activedescendant');searchList.replaceChildren();$('full-search-results').replaceChildren();
 searchResults.forEach((place,i)=>{
  const name=document.createElement('strong');name.textContent=place.label;
  const detail=document.createElement('small');detail.textContent=`${place.chart_title} · ${place.coordinates[1].toFixed(5)}°, ${place.coordinates[0].toFixed(5)}°`;
  const li=document.createElement('li');
  if(place.match_count>1){
   const count=document.createElement('span');count.className='result-count';
   uiText(count,'{n} nearby hits',{n:place.match_count});detail.append(count);
  }
  const badge=document.createElement('span');badge.className='photo-badge';
  if(place.photos?.length){
   const overhead=place.photos.some(p=>!p.perspective),perspective=place.photos.some(p=>p.perspective);
   uiText(badge,`📷 ${place.photos.length} aerial photo${place.photos.length===1?'':'s'} · ${overhead&&perspective?'overhead & perspective':perspective?'perspective':'overhead'}`);
  }
  if(searchMode==='full'){
   const button=document.createElement('button');button.type='button';button.append(name,detail);if(place.photos?.length)button.append(badge);button.onclick=()=>chooseResult(i);li.append(button);
   if(place.photos?.length){const view=document.createElement('button');view.type='button';view.className='search-view-photos';uiText(view,'View photos');uiAttr(view,'aria-label','View aerial photos of {label}',{label:place.label});view.onclick=()=>photoLayer.openPhotos(place.chart_id,place.photos,view);li.append(view)}
   if(place.alternatives?.length){
    const group=document.createElement('details'),summary=document.createElement('summary');
    uiText(summary,'Show nearby matches ({n})',{n:place.alternatives.length});group.append(summary);
    for(const alt of place.alternatives){
     const choice=document.createElement('button'),source=document.createElement('small');
     choice.type='button';choice.append(document.createTextNode(alt.label));
     source.textContent=alt.chart_title+' · '+ChartPlaces.format(alt.coordinates);
     choice.append(source);choice.onclick=()=>chooseResult(i,alt);group.append(choice);
     if(alt.photos?.length){
      const view=document.createElement('button');view.type='button';view.className='search-view-photos';
      uiText(view,'View photos');uiAttr(view,'aria-label','View aerial photos of {label}',{label:alt.label});
      view.onclick=()=>photoLayer.openPhotos(alt.chart_id,alt.photos,view);group.append(view);
     }
    }
    li.append(group);
   }
   $('full-search-results').append(li);
  }else{
   li.id=`place-result-${request}-${i}`;li.setAttribute('role','option');li.setAttribute('aria-selected','false');li.append(name,detail);if(place.photos?.length)li.append(badge);li.onpointerdown=e=>e.preventDefault();li.onclick=()=>chooseResult(i);searchList.append(li);
  }
 });
 const instant=searchMode==='instant'&&document.activeElement===searchInput&&searchResults.length>0;
 searchList.hidden=!instant;$('search-suggestions').hidden=!instant;searchInput.setAttribute('aria-expanded',String(instant));
 uiText($('search-status'),searchMessage);
 if(searchMode==='full'){uiText('results-heading','Results for “{text}”',{text});uiText($('results-summary'),searchMessage)}
}
function submitSearch(){
 const text=searchInput.value.trim();if(!text){uiText($('search-status'),'Enter a place name.');searchInput.focus();return}
 const point=ChartPlaces.parse(text);
 if(point){cancelSearch();dismissResults();closeResults();chooseResult(-1,{coordinates:point,label:ChartPlaces.format(point),chart_title:'WGS 84',chart_id:visibleChart||selectedChart});return}
 cancelSearch();hideSuggestions();searchMode='full';$('search-panel').hidden=false;$('chart-settings').hidden=true;
 shell.select('search');
 uiText('results-heading','Results for “{text}”',{text});uiText($('results-summary'),'Searching chart names…');$('full-search-results').replaceChildren();
 searchPlaces(searchSequence,text,selectedChart);
}
searchInput.oninput=()=>{
 cancelSearch();dismissResults();
 if(searchMode==='full')shell.select('layers',!shell.mobile&&!!shell.current);
 closeResults();const text=searchInput.value.trim();
 if(!text)placePanel.close()
 if(!text){uiText($('search-status'),'Enter a place name. One or two characters match exact names.');return}
 searchPlaces(searchSequence,text,selectedChart,true);
};
searchInput.onkeydown=e=>{
 if(e.key==='Escape'){e.preventDefault();if(!$('search-suggestions').hidden)hideSuggestions();else clearSearch();return}
 if(e.key==='Enter'){e.preventDefault();if(searchActive>=0)chooseResult(searchActive);else submitSearch();return}
 if(!searchResults.length||searchMode!=='instant')return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();$('search-suggestions').hidden=false;searchList.hidden=false;searchInput.setAttribute('aria-expanded','true');activateResult((searchActive+(e.key==='ArrowDown'?1:searchActive<0?0:-1)+searchResults.length)%searchResults.length)}
};
searchInput.onfocus=()=>{if(searchMode==='instant'&&searchResults.length)renderSearchResults(searchSequence,searchInput.value.trim())};
searchInput.onblur=()=>hideSuggestions();
$('show-all-results').onpointerdown=e=>e.preventDefault();
$('show-all-results').onclick=submitSearch;
document.querySelector('.place-search').onsubmit=e=>{e.preventDefault();submitSearch()};
$('close-results').onclick=()=>{cancelSearch();dismissResults();shell.select('layers');searchInput.focus()};
$('search-clear').onclick=()=>{clearSearch();searchInput.focus()};
// Photographs have their own camera markers and visibility control.
const hiddenFeatureTypes=new Set([0x10614,0x1070d]);
const polygonColors={0x10100:'#e6dfbd',0x10101:'#e6dfbd',0x10102:'#cfba8e',0x10300:'#e0eff1',0x10301:'#b7ca9e',0x10302:'#95c9dc',0x10303:'#a8d2e1',0x10304:'#bddce8',0x10305:'#d1e5ec',0x10306:'#e1eef0',0x10307:'#eff4f2',0x10308:'#f2f6f3',0x10905:'#ded9c4'};
const polygonOrder=[0x4b,0x10106,0x10104,0x10100,0x10101,0x10102,0x10300,0x10301,0x10302,0x10303,0x10304,0x10305,0x10306,0x10307,0x10308];
const number=n=>n.toLocaleString('en-US');
const nightColors={0x10100:'#4c5a48',0x10101:'#4c5a48',0x10102:'#66694c',0x10300:'#182f40',0x10301:'#405949',0x10302:'#20515d',0x10303:'#1e4656',0x10304:'#1a3e50',0x10305:'#18374b',0x10306:'#142e43',0x10307:'#122b3e',0x10308:'#10273b',0x10905:'#474e46'};
function darkMap(){return document.documentElement.dataset.theme==='dark'}
function camera(){
 if(!projection||projection.width!==width||projection.height!==height||projection.scale!==scale||projection.pitch!==pitch||projection.yaw!==yaw||projection.center[0]!==center[0]||projection.center[1]!==center[1])projection=new ChartView.Camera({width,height,center,scale,pitch,yaw});
 return projection;
}
function screen(p){return camera().screen(project(p))}
function coord(x,y){return unproject(camera().ground(x,y))}
function viewport(){
 const b=camera().bounds(),sw=unproject(b.slice(0,2)),ne=unproject(b.slice(2));
 const west=Math.max(-180,Math.min(179.999999,sw[0])),south=Math.max(-85,Math.min(84.999999,sw[1]));
 return [west,south,Math.max(west+.000001,Math.min(180,ne[0])),Math.max(south+.000001,Math.min(85,ne[1]))];
}
function detailBits(){return Math.max(11,Math.min(24,Math.round(Math.log2(scale)+10)))}
function fitBounds(b){
 if(!meta)return;boat.pause();const rect=canvas.getBoundingClientRect();width=rect.width;height=rect.height;resizeCanvas();
 const a=project(b.slice(0,2)),z=project(b.slice(2));center=[(a[0]+z[0])/2,(a[1]+z[1])/2];
 const flatScale=Math.min(width/(z[0]-a[0]),height/(z[1]-a[1]))*.90;
 scale=flatScale;
 if(pitch||yaw){
  const corners=[a,[a[0],z[1]],z,[z[0],a[1]]];let low=0,high=flatScale*4;
  for(let i=0;i<36;i++){const mid=(low+high)/2,c=new ChartView.Camera({width,height,center,scale:mid,pitch,yaw});
   if(corners.every(p=>{const [x,y]=c.screen(p);return Number.isFinite(x)&&x>=width*.05&&x<=width*.95&&y>=height*.05&&y<=height*.95}))low=mid;else high=mid;
  }scale=low;
 }
 viewReady=true;draw();schedule(0);
}
function fit(){if(meta)fitBounds(meta.initial_bbox)}
function fitCoverage(){if(meta)fitBounds(meta.coverage_bbox)}
function path(f){const paths=camera().paths(f.projected,f.kind==='polygon');ctx.beginPath();for(const points of paths){points.forEach(([x,y],i)=>{if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y)});if(f.kind==='polygon')ctx.closePath()}return paths}
function label(text,x,y,color='#33565e',size=11){ctx.font=`${size}px Segoe UI, sans-serif`;ctx.textAlign='center';ctx.lineWidth=3;ctx.strokeStyle=darkMap()?'#102635':'#f5f7ed';ctx.strokeText(text,x,y);ctx.fillStyle=darkMap()?(color==='#295d7a'?'#9ddced':'#eee5c6'):color;ctx.fillText(text,x,y)}
function symbol(f,x,y){
 ctx.save();ctx.translate(x,y);ctx.lineWidth=1.2;ctx.strokeStyle=darkMap()?'#c3d6d7':'#4f6260';ctx.fillStyle=darkMap()?'#37535f':'#fffdf0';ctx.beginPath();
 if(f.type>=0x10200&&f.type<0x10300){
  if(f.type===0x10207){ctx.moveTo(-2,4);ctx.lineTo(2,-5);ctx.moveTo(-4,5);ctx.lineTo(4,5)}
  else if(f.type>=0x1020e&&f.type<=0x10215||f.type===0x10206){ctx.moveTo(-4,4);ctx.lineTo(0,-5);ctx.lineTo(4,4);ctx.closePath();ctx.fill()}
  else{ctx.moveTo(0,-5);ctx.lineTo(3,0);ctx.lineTo(0,5);ctx.lineTo(-3,0);ctx.closePath();ctx.fill()}
  ctx.stroke();
 }else if(f.type>=0x10100&&f.type<0x10200){
  ctx.strokeStyle='#955987';ctx.fillStyle='#c273aa';ctx.arc(0,0,3,0,Math.PI*2);ctx.fill();ctx.moveTo(-6,0);ctx.lineTo(6,0);ctx.moveTo(0,-6);ctx.lineTo(0,6);ctx.stroke();
 }else if([0x10402,0x10403].includes(f.type)){
  ctx.ellipse(0,0,5,2.5,0,0,Math.PI*2);ctx.moveTo(-6,-4);ctx.lineTo(6,4);ctx.moveTo(-6,4);ctx.lineTo(6,-4);ctx.stroke();
 }else if(f.type>=0x10400&&f.type<=0x1040f){
  ctx.moveTo(-3,-3);ctx.lineTo(3,3);ctx.moveTo(3,-3);ctx.lineTo(-3,3);ctx.stroke();
  if(f.type!==0x1040c){ctx.beginPath();ctx.setLineDash([1,2]);ctx.arc(0,0,5,0,Math.PI*2);ctx.stroke()}
 }else if(f.type===0x10304||f.type===0x10307){
  if(f.type===0x10307)ctx.arc(0,0,3,0,Math.PI*2);else ctx.rect(-3,-3,6,6);ctx.fillStyle='#9b9788';ctx.fill();ctx.stroke();
 }else if([0x10305,0x10306,0x10308,0x1030b].includes(f.type)){
  ctx.moveTo(-3,4);ctx.lineTo(0,-5);ctx.lineTo(3,4);ctx.moveTo(-4,-2);ctx.lineTo(4,-2);ctx.stroke();
 }else{
  ctx.arc(0,0,ChartFeatures.describe(f).known?2.5:3.5,0,Math.PI*2);ctx.fill();ctx.stroke();
 }
 ctx.restore();
}
function sortAreas(items){
 return items.filter(f=>f.kind==='polygon').sort((a,b)=>{
  const ai=polygonOrder.indexOf(a.type),bi=polygonOrder.indexOf(b.type);
  return (ai<0?50:ai)-(bi<0?50:bi);
 });
}
function areas(){
 if(areaSource!==features){areaSource=features;sortedAreas=sortAreas(features)}
 return sortedAreas;
}
const noPicking={add(){}};
function drawVectors(features,polygons,speedAreas,experimentalSpeedAreas,hits,primary,atCentre,moving){
 if(moving)hits=noPicking;
 function drawAreas(overlays){
 for(const f of polygons){
  if(!!polygonColors[f.type]===overlays)continue;
  if(hiddenFeatureTypes.has(f.type)||!layers[ChartFeatures.layer(f)])continue;
  // Backgrounds are container geometry, not selectable chart objects.
  if(ChartFeatures.backgrounds.has(f.type))continue;
  const color=(darkMap()?nightColors:polygonColors)[f.type],paths=path(f);
  if(color){ctx.fillStyle=color;ctx.fill();for(const points of paths)hits.add(f,points,true)}
  else{const known=ChartFeatures.describe(f).known;ctx.save();if(known){ctx.fillStyle='#a2779d0d';ctx.fill()}ctx.strokeStyle=known?'#a2779d':'#7c8581';ctx.lineWidth=.8;ctx.setLineDash([5,4]);ctx.stroke();ctx.restore();for(const points of paths)hits.add(f,points,known)}
 }
 }
 drawAreas(false);
 if(primary){
  const aerial=imagery.draw(ctx,camera());
  terrainLayer.draw(ctx,camera(),layers,aerial,moving);
 }
 drawAreas(true);
 // Show the chart label when the view centre lies inside a displayed area,
 // including when all of the polygon's edges are outside the viewport.
 const centreInside=points=>{let hit=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const a=points[i],b=points[j];if((a[1]>height/2)!==(b[1]>height/2)&&width/2<(b[0]-a[0])*(height/2-a[1])/(b[1]-a[1])+a[0])hit=!hit}return hit};
 const centreLabels=new Set();
 if(layers.experimentalSpeedAreas){
  for(const f of experimentalSpeedAreas){const paths=path(f);if(paths.some(centreInside))centreLabels.add(`Possible: ${f.label}`);ctx.save();ctx.fillStyle='rgba(232,169,55,0.23)';ctx.fill();ctx.strokeStyle='rgba(154,100,23,0.85)';ctx.lineWidth=1.2;ctx.setLineDash([5,4]);ctx.stroke();ctx.restore();for(const points of paths)hits.add(f,points,true)}
 }
 if(layers.speedAreas){
  for(const f of speedAreas){const paths=path(f);if(paths.some(centreInside))centreLabels.add(f.label);ctx.save();ctx.fillStyle='rgba(225,105,72,0.25)';ctx.fill();ctx.strokeStyle='rgba(177,72,49,0.8)';ctx.lineWidth=1.2;ctx.setLineDash([]);ctx.stroke();ctx.restore();for(const points of paths)hits.add(f,points,true)}
 }
 if(atCentre){$('speed-here').textContent=[...centreLabels].join(' · ');$('speed-here').hidden=!centreLabels.size}
 for(const f of features){if(f.kind!=='line')continue;
  if(hiddenFeatureTypes.has(f.type)||f.tile?.startsWith('F')&&!layers.fishing||!layers[ChartFeatures.layer(f)])continue;
  // Avoid drawing flat chart contours over the displaced model isolines.
  if((terrainLayer.seabed||moving)&&ChartFeatures.layer(f)==='water'&&f.type!==0x10307)continue;
  const paths=path(f),style=ChartFeatures.lineStyle(f);ctx.lineWidth=style.width;ctx.strokeStyle=darkMap()?(ChartFeatures.layer(f)==='water'?'#437487':f.type===0x10101?'#aab18b':'#a7889c'):style.color;ctx.setLineDash(style.dash);ctx.stroke();ctx.setLineDash([]);for(const points of paths)hits.add(f,points);
 }
 const occupied=new Set();
 function textFree(text,x,y,color,size,cell=60){
  const key=`${Math.floor(x/(moving?cell*1.6:cell))},${Math.floor(y/(moving?30:18))}`;
  if(occupied.has(key))return false;
  occupied.add(key);label(text,x,y,color,size);return true;
 }
 for(const f of features){if(f.kind!=='point'||hiddenFeatureTypes.has(f.type))continue;const raised=terrainLayer.symbol(f);
   const p=f.projected[0], z=terrainLayer.offset(p,f.type>=0x10300&&f.type<=0x10302?'terrain':'surface');
   const [x,y]=camera().screen([p[0],p[1],z]);if(!Number.isFinite(x)||x<0||x>width||y<0||y>height)continue;
  const depth=Number.isFinite(f.depth_m),sounding=f.type>=0x10300&&f.type<=0x10303,text=[0x10500,0x10600].includes(f.type);
  if(ChartFeatures.speedPoint(f)&&layers.speedAreas){ctx.save();ctx.fillStyle='#fff';ctx.strokeStyle='#b14831';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='#b14831';ctx.font='bold 9px Segoe UI, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(f.label.match(/\d+(?:[.,]\d+)?/)[0],x,y);ctx.restore();hits.add({...f,speedPoint:true},[[x,y]]);continue}
  if(sounding){if(!layers.depth)continue;if(depth){if(!textFree(String(f.depth_m),x,y,'#295d7a',10,36))continue}else symbol(f,x,y)}
  else if(text){if(!layers.text||!f.label||!textFree(f.label,x,y,'#5d6257',11))continue}
  else{if(!layers.symbols&&!(depth&&layers.depth))continue;
   if(raised&&layers.symbols){
     hits.add(f,[raised]);
     if(f.type!==0x10304){
       ctx.beginPath();ctx.arc(x,y,3.8,0,Math.PI*2);ctx.strokeStyle=darkMap()?'#b8d5df':'#274853';ctx.lineWidth=1.2;ctx.stroke();
     }
    }else if(layers.symbols)symbol(f,x,y);
   if(depth&&layers.depth)textFree(String(f.depth_m),x+9,y+12,'#295d7a',10,36);
  }
  hits.add(f,[[x,y]]);
 }
}
// A single low-cost strip fills the otherwise blank edge of a moving 2D
// preview. It owns no hit targets and dies with this particular bitmap.
function paintLeadingEdge(frame,camera,box,items){
 if(frame!==rendered||items.length>4000)return;
 const [x,y]=camera.screen(project([box[0],box[3]]));
 const [right,bottom]=camera.screen(project([box[2],box[1]]));
 const w=right-x,h=bottom-y;
 if(w<=0||h<=0||w*h>1600000)return;
 const strip=document.createElement('canvas');
 strip.width=Math.ceil(w);strip.height=Math.ceil(h);
 const c=strip.getContext('2d'),colors=darkMap()?nightColors:polygonColors;
 c.translate(-x,-y);
 for(const f of sortAreas(items)){
  if(!colors[f.type]||!layers[ChartFeatures.layer(f)])continue;
  c.beginPath();
  for(const coord of f.coords)c.lineTo(...camera.screen(project(coord)));
  c.fillStyle=colors[f.type];c.fill();
 }
 frame.edge={strip,x,y,w,h};
}
function drawPreview(){
 const ratio=canvasRatio(),k=scale/rendered.scale;
 ctx.setTransform(ratio,0,0,ratio,0,0);
 ctx.fillStyle=darkMap()?'#142d3c':'#e5eff0';ctx.fillRect(0,0,width,height);
 const x=width/2-k*rendered.width/2+(rendered.center[0]-center[0])*scale;
 const y=height/2-k*rendered.height/2+(center[1]-rendered.center[1])*scale;
 const edge=rendered.edge;
 if(edge)ctx.drawImage(edge.strip,x+k*edge.x,y+k*edge.y,k*edge.w,k*edge.h);
 ctx.drawImage(rendered.canvas,x,y,rendered.width*k,rendered.height*k);
 uiText($('detail'),`Detail level ${detailBits()} / 24`);
}
let inspection=null;
function draw(full=true){
 if(full&&frame!==null){cancelAnimationFrame(frame);frame=null}
 const moving=!full||flight.playing;
 const quality=moving?'moving':'full';
 if(canvas.dataset.quality!==quality)canvas.dataset.quality=quality;
 const heading=((yaw*180/Math.PI)%360+360)%360;
 $('north').querySelector('svg').style.transform='rotate('+(-heading)+'deg)';
 $('bearing').textContent=Math.round(heading)%360?(Math.round(heading)%360)+'°':'N';
 photoLayer.draw();placePanel.draw();profile.position();flight.place();
 positionSearchMarker();
 boat?.draw();
 if(!full&&!compare.active&&rendered&&pitch===0&&yaw===0)return drawPreview();
 const ratio=canvasRatio();ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);ctx.fillStyle=darkMap()?'#142d3c':'#e5eff0';ctx.fillRect(0,0,width,height);hits.clear();
 compare.draw(ctx,width,height,
  atCentre=>drawVectors(features,areas(),speedAreas,experimentalSpeedAreas,hits,true,atCentre,moving),
  (second,index,atCentre)=>drawVectors(second.features,second.polygons,second.speedAreas,second.experimentalSpeedAreas,index,false,atCentre,moving));
 // Relief and imagery can finish loading while the pointer is stationary.
 if(!$('tooltip').hidden&&inspection?.camera===camera())inspectAt(inspection.x,inspection.y);
 else $('tooltip').hidden=true;
 if(routeResult){
  const paths=camera().paths(routeResult.coords.map(project));ctx.save();ctx.lineWidth=5;ctx.strokeStyle='#fff';ctx.setLineDash(routeResult.reference?[7,7]:[]);ctx.beginPath();for(const points of paths)points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();ctx.lineWidth=2.5;ctx.strokeStyle='#dc6731';ctx.stroke();ctx.restore();
 }
 for(let i=0;i<routePoints.length;i++){const [x,y]=screen(routePoints[i]);if(!Number.isFinite(x)||!Number.isFinite(y))continue;const destination=routeMode!=='manual'&&(routeReverse?!i:!!i);ctx.save();ctx.fillStyle=destination?'#b14e35':'#247e80';ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='#fff';ctx.font='bold 10px Segoe UI, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(routeMode==='manual'?String(i+1):destination?'B':'A',x,y);ctx.restore()}
 measure.draw(ctx,camera());
 if(meta){const b=meta.coverage_bounds;path({kind:'polygon',projected:[[b[0],b[1]],[b[0],b[3]],[b[2],b[3]],[b[2],b[1]]].map(project)});ctx.strokeStyle='#537f8060';ctx.lineWidth=1;ctx.setLineDash([6,6]);ctx.stroke();ctx.setLineDash([])}
 const left=camera().ground(24,height-20),right=camera().ground(124,height-20),lat=unproject(left)[1],metersPerPixel=111320*Math.cos(lat*Math.PI/180)*Math.hypot(right[0]-left[0],right[1]-left[1])/100;
 const target=metersPerPixel*100,power=10**Math.floor(Math.log10(target)),m=[1,2,5,10].map(n=>n*power).reduce((a,b)=>Math.abs(a-target)<Math.abs(b-target)?a:b);
 $('scale').style.width=`${m/metersPerPixel}px`;$('scale').textContent=m>=1000?`${m/1000} km`:`${m} m`;
 uiText($('detail'),`Detail level ${detailBits()} / 24`);
 if(!perspective&&!compare.active&&pitch===0&&yaw===0){const bitmap=document.createElement('canvas');bitmap.width=canvas.width;bitmap.height=canvas.height;bitmap.getContext('2d').drawImage(canvas,0,0);rendered={canvas:bitmap,center:[...center],scale,width,height}}else rendered=null;
}
function preview(){if(frame===null)frame=requestAnimationFrame(()=>{frame=null;draw(false)})}
let loadingTimer=null;
function setLoading(active,reading=active){
 const loading=$('map-loading');
 // Keep the busy signal through a drag, but only time actual requests.
 if(reading&&loadingTimer===null){
  loadingTimer=setTimeout(()=>{
   loading.dataset.visible='true';
   uiText('status','Reading chart tiles…');
  },160);
 }else if(!reading&&loadingTimer!==null){
  clearTimeout(loadingTimer);loadingTimer=null;delete loading.dataset.visible;
 }
 if(loading.hidden===active)loading.hidden=!active;
 if(canvas.getAttribute('aria-busy')!==String(active))canvas.setAttribute('aria-busy',String(active));
}
function pending(reading=false){clearTimeout(boatTimer);ahead.cancel();imagery.cancel();compare.cancel();terrainLayer.cancel();++sequence;if(controller)controller.abort();hits.clear();$('tooltip').hidden=true;$('speed-here').hidden=true;setLoading(true,reading)}
let overviewPoll=null,waitingOverview=null;
function stopOverviewWait(){
 clearTimeout(overviewPoll);overviewPoll=null;waitingOverview=null;
}
function waitForOverview(chartId){
 if(waitingOverview!==chartId)stopOverviewWait();
 waitingOverview=chartId;
 if(overviewPoll||document.hidden)return;
 const generation=metadataSequence;
 overviewPoll=setTimeout(async()=>{
  overviewPoll=null;
  try{const response=await fetch('/api/metadata?chart='+encodeURIComponent(chartId));const data=await response.json();
   if(generation!==metadataSequence||waitingOverview!==chartId||document.hidden)return;
   if(response.ok&&data.overview_available){stopOverviewWait();if(meta)schedule(0)}else if(meta)waitForOverview(chartId);
  }catch{if(meta&&generation===metadataSequence&&waitingOverview===chartId)waitForOverview(chartId)}
 },5000);
}
// Recover one additional detail level for speed overlays when the full viewport
// exceeded the subdivision budget. Each small read uses the chosen base chart.
async function speedDetail(chart,bounds,bits,request,signal){
 const [w,s,e,n]=bounds,mx=(w+e)/2,my=(s+n)/2,boxes=[[w,s,mx,my],[mx,s,e,my],[w,my,mx,n],[mx,my,e,n]],found=[],seen=new Set();
 for(let i=0;i<boxes.length;i++){
  const url=`/api/features?chart=${encodeURIComponent(chart)}&bbox=${boxes[i].join(',')}&bits=${bits}&fishing=0&compact=1&client=${clientId}-speed-${i}&generation=${request}`;
  const response=await fetch(url,{signal});const data=await response.json();if(!response.ok)throw Error(data.error||'Could not load speed detail');
  if(data.chart_id!==chart||data.warnings?.length||data.stats?.effective_bits<bits)throw Error('Speed detail is incomplete for this view');
  for(const f of data.features){if(!(f.kind==='polygon'&&[0x10507,0x1050e].includes(f.type)||f.kind==='line'&&f.type===0x10507||f.kind==='point'&&[0x10500,0x10802].includes(f.type)))continue;
   const key=JSON.stringify([f.kind,f.type,f.tile,f.label,f.coords]);if(!seen.has(key)){seen.add(key);f.projected=f.coords.map(project);found.push(f)}
  }
 }
 return found;
}
async function load(){
 clearTimeout(boatTimer);
 if(!meta)return;
 updateBuildStatus();
 const request=++sequence;if(controller)controller.abort();controller=new AbortController();const bounds=viewport(),bits=detailBits();setLoading(true);
 chartRead=camera();chartReadTime=performance.now();
 try{const response=await fetch(`/api/features?chart=${encodeURIComponent(selectedChart)}&overlays=${encodeURIComponent([...selectedOverlays].join(','))}&bbox=${bounds.join(',')}&bits=${bits}&fishing=${layers.fishing?1:0}&compact=1&client=${clientId}&generation=${request}`,{signal:controller.signal});const data=await response.json();if(request!==sequence)return;if(!response.ok)throw Error(data.error);
  visibleChart=data.chart_id||'';routeWarning();
  if(routeMode==='manual'&&selectedChart==='auto'&&visibleChart)profile.resolve(visibleChart);
  uiText('active-chart',data.chart_title?'Active: {title}':'',{title:data.chart_title});
  features=data.features;for(const f of features)f.projected=f.coords.map(project);
  speedAreas=ChartFeatures.speedAreas(features);experimentalSpeedAreas=ChartFeatures.experimentalSpeedAreas(features);
  compare.options(catalog,data.chart_id,data.chart_title);compare.load(bounds,bits,layers.fishing);
  terrainLayer.load(data.chart_id,areas(),features);
  if(imagery.enabled)imagery.load(data.chart_id,bounds,bits,scale);
  draw();photoLayer.load(data.chart_id,viewport());$('empty').hidden=features.length>0||compare.active;
  // The optional four speed-detail reads must never hold up the base chart.
  if((layers.speedAreas||layers.experimentalSpeedAreas)&&data.stats.effective_bits>=19&&data.stats.effective_bits<Math.min(bits,23)&&Math.max(bounds[2]-bounds[0],bounds[3]-bounds[1])<=.25){
   setLoading(false);uiText('status','Reading speed details…');
   try{
    const extra=await speedDetail(data.chart_id,bounds,data.stats.effective_bits+1,request,controller.signal);
    if(request!==sequence)return;
    if(extra.length){
     const combined=features.concat(extra);
     speedAreas=ChartFeatures.speedAreas(combined);experimentalSpeedAreas=ChartFeatures.experimentalSpeedAreas(combined);
     draw();
    }
   }catch(e){if(e.name==='AbortError'||request!==sequence)return;data.warnings.push(e.message)}
  }
  if(!compare.active&&!flight.active&&!selectedOverlays.size&&!imagery.enabled){
   ahead.queue(camera(),data,request,layers.fishing,rendered,catalog.find(c=>c.id===visibleChart)?.coverage_bbox);
  }else ahead.clear();
  if(data.warnings.some(w=>w.includes('Overview cache missing'))){
   updateBuildStatus(2000);waitForOverview(data.chart_id);
  }else if(waitingOverview)stopOverviewWait();
  const s=data.stats;if(s.effective_bits!==undefined)uiText($('detail'),`Detail level ${s.effective_bits} / 24`);uiText($('status'),data.warnings.length?'Showing with limitations':'Chart loaded');
  uiText($('stats'),s.features===undefined?'Outside chart coverage.':`${number(s.features)} features · ${s.overview_cache?'local overview cache':`${number(s.subdivisions)} tiles`}\n${number(Math.round(s.bytes_read/1024))} kB read · ${s.seconds.toFixed(2)} s`);
  $('stats').style.whiteSpace='pre-line';uiText($('error-count'),data.warnings.length?`${data.warnings.length} decoding warnings`:'No decoding errors in this view');uiText('error-list',data.warnings.join('\n'));
 }catch(e){if(e.name==='AbortError'||request!==sequence)return;uiText($('status'),'Could not load chart');uiText($('error-count'),'Error');uiText('error-list',e.message);compare.stop();imagery.clear();terrainLayer.clear();features=[];speedAreas=[];experimentalSpeedAreas=[];draw()}
 finally{if(request===sequence)setLoading(false)}
}
function schedule(delay=0){
 pending();clearTimeout(timer);
 // Avoid a history write and a network read for every wheel/slider event.
 if(!delay)writeUrlView();
 timer=setTimeout(()=>{if(delay)writeUrlView();load()},delay);
}
function zoom(factor,x=width/2,y=height/2,delay=0){
 const before=coord(x,y);
 scale=Math.max(3,Math.min(1400000,scale*factor));
 if(boat.locked){boat.align(delay);return}
 const after=coord(x,y),a=project(before),b=project(after);
 if(x!==width/2||y!==height/2)center=[center[0]+a[0]-b[0],center[1]+a[1]-b[1]];
 preview();schedule(delay);
}
let lastWheel=-Infinity;
canvas.addEventListener('wheel',e=>{
 e.preventDefault();
 const r=canvas.getBoundingClientRect(),now=performance.now(),gap=now-lastWheel;
 lastWheel=now;
 // Render the preview at frame rate. Give a trackpad burst enough time to
 // coalesce, but never make a button click wait for another event.
 const delay=gap>150?32:Math.max(45,Math.min(90,Math.round(gap*1.6+16)));
 zoom(Math.exp(-e.deltaY*.0015),e.clientX-r.left,e.clientY-r.top,delay);
},{passive:false});
canvas.addEventListener('dblclick',e=>{const r=canvas.getBoundingClientRect();zoom(3,e.clientX-r.left,e.clientY-r.top)});
canvas.addEventListener('pointerdown',e=>{if((e.button!==0&&e.button!==2)||e.isPrimary===false||drag)return;e.preventDefault();$('route-context').hidden=true;canvas.focus({preventScroll:true});const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let routeIndex=-1,offset=[0,0],best=13;
 const takeover=flight.active;
 if(takeover)flight.stop(false);
 measure.hover(null);if(!takeover&&!profile.visible&&e.button===0&&routeMode==='manual'&&!placePanel.picking&&!measure.picking)for(let i=0;i<routePoints.length;i++){const p=screen(routePoints[i]),d=Math.hypot(p[0]-x,p[1]-y);if(Number.isFinite(d)&&d<best){best=d;routeIndex=i;offset=[p[0]-x,p[1]-y]}}
 drag={pointerId:e.pointerId,takeover,right:e.button===2,rotate:e.button===2&&perspective,yaw,pitch,moved:false,x:e.clientX,y:e.clientY,center:[...center],camera:camera(),anchor:camera().ground(x,y),routeIndex,offset,original:routeIndex<0?null:[...routePoints[routeIndex]]};canvas.setPointerCapture(e.pointerId);$('tooltip').hidden=true});
function inspectAt(x,y){
 inspection={camera:camera(),x,y};
 const best=hitAt(x,y),tip=$('tooltip');
 // A floating mark and the seabed behind it share a screen pixel at a tilt.
 const sample=best?.f.kind==='point'?terrainLayer.sampleAt(best.f.coords[0]):terrainLayer.pick(x,y);
 tip.hidden=!best&&!sample&&!terrainLayer.seabed;
 if(tip.hidden)return;
 const rows=[];
 let p=sample?.coord||coord(x,y);
 if(best){
  const f=best.f,info=ChartFeatures.describe(f);
  if(f.kind==='point')p=f.coords[0];
  else if(!sample)p=coord(...best.position);
  rows.push(f.speedPoint?'Speed limit text':f.experimentalSpeedArea?'Possible speed limit area':f.speedArea?'Speed limit area':info.name);
  if(f.label)rows.push(f.label);
  if(f.experimentalSpeedArea)rows.push('Inferred from chart text inside this area; boundary and limit unverified');
  if(f.speedPoint)rows.push('Chart text at this location; area boundary not identified');
  if(Number.isFinite(f.depth_m))rows.push((f.kind==='point'&&f.type===0x10303?'Height':'Depth')+': '+f.depth_m+' m');
  if(!info.known&&!f.speedArea&&!f.experimentalSpeedArea)rows.push('Meaning not yet identified');
  rows.push(info.kind+' · Type '+info.code);
 }
 if(sample){
  const mismatch=sample.land?sample.value<0:sample.value>0;
  if(mismatch)rows.push('DEM and coastline disagree · elevation uncertain');
  else rows.push((sample.land?'DEM elevation':'DEM depth')+' ≈ '+Math.abs(sample.value).toFixed(1)+' m · model');
 }else if(terrainLayer.seabed)rows.push('No DEM sample here');
 rows.push(Math.abs(p[1]).toFixed(5)+'° '+(p[1]<0?'S':'N')+', '+Math.abs(p[0]).toFixed(5)+'° '+(p[0]<0?'W':'E'));
 tip.replaceChildren();rows.forEach((text,i)=>{const row=document.createElement(i===0?'strong':'div');if(i===1&&best?.f.label)row.textContent=text;else uiText(row,text);tip.append(row)});
 tip.style.maxWidth=`${Math.max(80,Math.min(280,width-24))}px`;
 tip.style.left=`${Math.max(8,Math.min(width-tip.offsetWidth-8,x+14))}px`;tip.style.top=`${Math.max(8,Math.min(height-tip.offsetHeight-8,y+14))}px`;
}
canvas.addEventListener('pointermove',e=>{const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;const p=coord(x,y);$('coords').textContent=`${p[1].toFixed(5)}° N  ${p[0].toFixed(5)}° E`;
 if(drag){if(e.pointerId!==drag.pointerId)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(!drag.moved&&Math.hypot(dx,dy)<6)return;e.preventDefault();drag.moved=true;
  if(drag.right&&!drag.rotate)return;
  boat.pause();
  if(drag.routeIndex>=0){if(routeMode==='manual'&&routePoints[drag.routeIndex]){const target=coord(x+drag.offset[0],y+drag.offset[1]);if(target.every(Number.isFinite)&&Math.abs(target[0])<=180&&Math.abs(target[1])<=85){routePoints[drag.routeIndex]=target;updateManualRoute()}}return}
  pending();clearTimeout(timer);if(drag.rotate){yaw=drag.yaw+dx*.005;pitch=Math.round(Math.max(0,Math.min(60,drag.pitch-dy*.2)));$('pitch').value=String(pitch);$('pitch-value').textContent=`${Math.round(pitch)}°`;uiAttr('pitch','aria-valuetext',`${Math.round(pitch)} degrees`);preview();return}const ground=drag.camera.ground(x,y);center=[drag.center[0]+drag.anchor[0]-ground[0],drag.center[1]+drag.anchor[1]-ground[1]];center[1]=Math.max(-175,Math.min(175,center[1]));preview();return}
 if(measure.picking){if(e.pointerType==='mouse')measure.hover(p);return}
 inspectAt(x,y);
});
function chartClick(x,y){
 if(measure.picking){measure.pick(coord(x,y));return}
 if(placePanel.picking){placePanel.pin(coord(x,y));return}
 if(routePicking){routePick(coord(x,y));return}
 inspectAt(x,y);
 const f=hitAt(x,y)?.f;
 if(f?.kind==='point'&&!f.speedPoint){
   const info=ChartFeatures.describe(f);
   const name=ChartI18n.t(info.name);
   const description=(f.label?name+' · ':'')+info.code+(Number.isFinite(f.depth_m)?' · '+f.depth_m+' m':'');
   placePanel.show({label:f.label||name,description,coordinates:f.coords[0],chart_id:compare.right(x,width)?compare.id:visibleChart||selectedChart},false);
 }else if(!$('place-card').hidden)placePanel.close();
}
function endDrag(e){if(!drag||e.pointerId!==drag.pointerId)return;const {moved,rotate:dragRotate,right,routeIndex,original,takeover}=drag;drag=null;
 if(takeover&&!moved)return;
 if(routeIndex>=0){if(e.type==='pointercancel'&&moved&&routeMode==='manual'&&routePoints[routeIndex]){routePoints[routeIndex]=original;updateManualRoute()}return}
 if(moved){if(!right||dragRotate)schedule(0)}else if(e.type==='pointerup'){const r=canvas.getBoundingClientRect();if(right)showRouteContext(e.clientX-r.left,e.clientY-r.top);else chartClick(e.clientX-r.left,e.clientY-r.top)}}
canvas.addEventListener('contextmenu',e=>e.preventDefault());
let followGesture=null;
ChartGestures.attach(canvas,{
 getCamera:camera,
 onStart(){
  if(drag)endDrag({type:'pointercancel',pointerId:drag.pointerId});
  boat.hold(true);followGesture=boat.locked?camera():null;
  pending();clearTimeout(timer);$('route-context').hidden=true;
 },
 onChange(view){
  center=view.center;scale=view.scale;yaw=view.yaw;
  preview();
 },
 onEnd(){
  // Pinch zoom keeps the boat centred. A pan or deliberate twist takes control.
  const pinch=followGesture&&Math.abs(scale/followGesture.scale-1)>.025&&Math.abs(ChartBoat.turn(followGesture.yaw,yaw))<.12;
  followGesture=null;boat.hold(false);
  if(pinch&&boat.locked)boat.align();
  else{boat.pause();schedule(0)}
 }
});
canvas.addEventListener('pointerup',endDrag);canvas.addEventListener('pointercancel',endDrag);canvas.addEventListener('lostpointercapture',endDrag);canvas.addEventListener('pointerleave',()=>{measure.hover(null);$('tooltip').hidden=true});
canvas.addEventListener('keydown',e=>{const steps={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]};if(steps[e.key]){e.preventDefault();boat.pause();center=[center[0]+steps[e.key][0]*width/scale*.15,center[1]+steps[e.key][1]*height/scale*.15];draw();schedule()}else if(e.key==='+'||e.key==='=')zoom(1.5);else if(e.key==='-')zoom(1/1.5);else if(e.key==='Home')fit()});
$('zoom-in').onclick=()=>zoom(1.5);$('zoom-out').onclick=()=>zoom(1/1.5);$('reset').onclick=fit;$('coverage').onclick=fitCoverage;$('return').onclick=fitCoverage;
let visibleChart='',routeChart='',routeNotice='',routeLoading=false;
const routePanel=RoutePanel.create({restore:restoreTrip,fit:fitTrip,show:()=>shell.select('route')});
function fitTrip(coords){
 if(!coords?.length)return;
 const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);
 const w=Math.min(...xs),e=Math.max(...xs),s=Math.min(...ys),n=Math.max(...ys);
 const dx=Math.max(.001,(e-w)*.16),dy=Math.max(.0005,(n-s)*.16);
 shell.onMap();fitBounds([Math.max(-180,w-dx),Math.max(-85,s-dy),Math.min(180,e+dx),Math.min(85,n+dy)]);
}
function routeWarning(text=routeNotice){
 routeNotice=text;
 const different=routeChart&&visibleChart&&routeChart!==visibleChart;
 const message=different&&!routeResult?.reference?'The route and this view use different charts. Check the source before comparing.':text;
 $('route-change').hidden=!message;
 uiText('route-change',message);
}
function restoreTrip(entry){
 measure.finish();placePanel.close();placePanel.cancel();clearRoute();
 routeMode='manual';routePicking=false;routePoints=entry.coords.map(p=>p.slice());routeChart=entry.chart||'';
 $('route-clear').disabled=false;$('route-undo').disabled=false;
 routeWarning(entry.chart&&entry.chart!==(visibleChart||selectedChart)?
   'Saved on another chart. Check the route on the selected chart.':
   'Loaded as an editable line. Check the route on the selected chart.');
 updateManualRoute();fitTrip(routePoints);
}
function suspendRoute(){
 flight.bind();profile.clear();
 routeRequest++;routeController?.abort();routeController=null;cancelRouteDepth();
 visibleChart='';routeLoading=false;
 $('route-context').hidden=true;contextPoint=null;
 if(!routeMode)return;
 routeWarning('Chart changed. Route points kept. Checking chart data…');
 if(routeResult&&routeMode==='automatic')routeResult.reference=true;
}
function resumeRoute(){
 if(!routeMode)return;
 if(routeMode==='manual'){
   routeWarning('Chart changed. Points kept. Check the route against the new chart.');
   if(routeResult){flight.bind(routeResult.coords);updateManualDepth()}
 }else if(routePoints.length===2){
   if(routeReverse){routePoints.reverse();routeReverse=false}
   routePicking=false;$('route-start').setAttribute('aria-pressed','false');
   calculateRoute(true);
 }else{
   routeWarning('Chart changed. Check the route against the new chart.');
   if(routePoints.length){const point=routePoints[0];routePoints=[];routePick(point)}
 }
}
function collapseRoute(collapsed){
 $('route-info').classList.toggle('collapsed',collapsed);
 $('route-collapse').setAttribute('aria-expanded',String(!collapsed));
 for(const attr of ['title','aria-label'])uiAttr('route-collapse',attr,
  collapsed?'Expand route information':'Collapse route information');
}
$('route-collapse').onclick=()=>collapseRoute(!$('route-info').classList.contains('collapsed'));
$('plot-undo').onclick=()=>$('route-undo').click();
$('plot-finish').onclick=()=>$('route-finish').click();
function routeMessage(message){
 const editing=routePicking&&routeMode==='manual';
 $('route-info').classList.toggle('plotting',editing);
 $('plot-undo').disabled=!editing||routePoints.length===0;
 $('plot-finish').disabled=!editing||routePoints.length<2;
 if($('route-info').hidden||message&&!editing)collapseRoute(false);
 $('route-info').hidden=false;uiText($('route-kind'),routeMode==='manual'?'Manual route':'Automatic route');
 $('route-hint').hidden=routeMode!=='manual';uiText($('route-warning'),routeMode==='manual'?'No hazard or depth check. Not for navigation.':'Experimental · Depth and hazards are not verified. Not for navigation.');
 uiText($('route-status'),message);
}
function routeDistance(distance,details=''){
 flight.bind(routeResult?.reference?null:routeResult?.coords);
 routePanel.update(routeResult?.coords,routeChart||visibleChart||selectedChart);
 $('route-distance-value').textContent=distance.toFixed(2);$('route-distance').hidden=false;uiText($('route-meta'),details);$('route-meta').hidden=!details;
}
function cancelRouteDepth(){depthRequest++;clearTimeout(depthTimer);depthController?.abort();depthController=null;$('route-depth').hidden=true;$('route-depth').replaceChildren()}
function showRouteDepth(features,coords){
 const hits=profile.bind(routeResult?.coords,routeChart||visibleChart||selectedChart,features);
 const result=hits?{count:hits.length,depth:hits.reduce((min,h)=>Math.min(min,h.depth),Infinity)}:ChartRouting.nearbySoundings(features,coords);
 const box=$('route-depth');box.hidden=false;box.replaceChildren();
 if(!result.count){uiText(box,'No chart soundings found within 50 m. Depth unknown.');return}
 const title=document.createElement('strong'),note=document.createElement('small');
 uiText(title,`${result.depth.toFixed(1)} m · shallowest nearby sounding`);
 uiText(note,`${result.count} chart sounding${result.count===1?'':'s'} within 50 m; not the minimum depth along the route.`);
 box.append(title,note);
}
function updateManualDepth(){
 cancelRouteDepth();if(routeMode!=='manual'||!routeResult){profile.clear();return}
 profile.bind(routeResult.coords,selectedChart==='auto'?visibleChart:selectedChart);
 const request=depthRequest,coords=routeResult.coords.map(p=>[...p]),chart=selectedChart;
 $('route-depth').hidden=false;uiText($('route-depth'),'Reading nearby chart soundings…');
 depthTimer=setTimeout(async()=>{
  depthController=new AbortController();
  try{
   const lons=coords.map(p=>p[0]),lats=coords.map(p=>p[1]);
   const bbox=ChartRouting.bounds([Math.min(...lons),Math.min(...lats)],[Math.max(...lons),Math.max(...lats)]);
   const data=await loadRouteFeatures(bbox,chart,depthController.signal);
   if(request===depthRequest&&routeMode==='manual'){
     routeChart=data.chart;routeWarning();
     routePanel.update(routeResult.coords,routeChart);showRouteDepth(data.features,coords);
    }
  }catch(e){if(e.name!=='AbortError'&&request===depthRequest){uiText($('route-depth'),'Nearby soundings unavailable; depth unknown.')}}
 },500);
}
function clearRoute(){
 flight.bind();$('route-resume').hidden=true;
 routeChart='';routeLoading=false;routeWarning('');routePanel.clear();profile.clear();
 routeRequest++;routeController?.abort();routeController=null;cancelRouteDepth();routePoints=[];routeResult=null;routePicking=false;routeMode='';routeReverse=false;$('route-start').setAttribute('aria-pressed','false');$('route-manual').setAttribute('aria-pressed','false');$('route-finish').disabled=true;$('route-undo').disabled=true;$('route-clear').disabled=true;$('route-info').hidden=true;$('route-distance').hidden=true;$('route-meta').hidden=true;uiText($('route-status'),'');draw();
}
function pausePlot(){
 if(!routePicking)return;
 routePicking=false;$('route-finish').disabled=true;
 $('route-resume').hidden=false;
 $(routeMode==='manual'?'route-manual':'route-start').setAttribute('aria-pressed','false');
 routeMessage('Plotting paused. Resume in Routes.');
}
$('route-resume').onclick=()=>{
 boat.pause();flight.stop();measure.finish();placePanel.cancel();profile.close();shell.onMap();collapseRoute(false);
 routePicking=true;$('route-resume').hidden=true;
 $(routeMode==='manual'?'route-manual':'route-start').setAttribute('aria-pressed','true');
 $('route-finish').disabled=routeMode!=='manual'||routePoints.length<2;
 if(routeMode==='manual')updateManualRoute();
 else routeMessage(routePoints.length?'Select the next point.':'Select a start point on the chart.');
};
function showRouteContext(x,y){
 if(!meta)return;const point=coord(x,y);if(!point.every(Number.isFinite)||Math.abs(point[0])>180||Math.abs(point[1])>80)return;
 contextPoint=point;const menu=$('route-context');menu.hidden=false;menu.style.left=`${Math.max(0,Math.min(x,width-menu.offsetWidth))}px`;menu.style.top=`${Math.max(0,Math.min(y,height-menu.offsetHeight))}px`;$('context-start').focus({preventScroll:true});
}
document.addEventListener('pointerdown',e=>{if(!$('route-context').contains(e.target))$('route-context').hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('route-context').hidden){$('route-context').hidden=true;canvas.focus({preventScroll:true})}});
$('context-pin').onclick=()=>{
 $('route-context').hidden=true;
 if(contextPoint){measure.finish();profile.close();placePanel.pin(contextPoint)}
 contextPoint=null;
};
function chooseContextPoint(destination){
 const point=contextPoint;contextPoint=null;$('route-context').hidden=true;if(!point)return;
 const valid=routeMode==='automatic'&&(routePicking||routeResult),oldStart=valid?routePoints[routeReverse?1:0]:null,oldEnd=valid?routePoints[routeReverse?0:1]:null;
 const opposite=destination?oldStart:oldEnd;boat.pause();measure.finish();placePanel.close();placePanel.cancel();shell.onMap();clearRoute();routeMode='automatic';routePicking=true;routeReverse=!destination;
 $('route-start').setAttribute('aria-pressed','true');
 if(opposite){routePoints=[opposite];$('route-clear').disabled=false;routeReverse=!destination}
 else routeReverse=destination;
 routePick(point);
}
$('context-start').onclick=()=>chooseContextPoint(false);
$('context-end').onclick=()=>chooseContextPoint(true);
$('route-start').onclick=()=>{boat.pause();measure.finish();placePanel.close();placePanel.cancel();shell.onMap();clearRoute();routeMode='automatic';routePicking=true;$('route-start').setAttribute('aria-pressed','true');routeMessage('Select a start point on the chart.');canvas.focus({preventScroll:true})};
$('route-manual').onclick=()=>{boat.pause();measure.finish();placePanel.close();placePanel.cancel();shell.onMap();clearRoute();routeMode='manual';routePicking=true;$('route-manual').setAttribute('aria-pressed','true');routeMessage('Select the first route point on the chart.');canvas.focus({preventScroll:true})};
$('route-finish').onclick=()=>{if(routeMode!=='manual'||routePoints.length<2)return;routePicking=false;$('route-manual').setAttribute('aria-pressed','false');$('route-finish').disabled=true;updateManualRoute()};
$('route-undo').onclick=()=>{if(routeMode!=='manual'||!routePoints.length)return;routePoints.pop();$('route-clear').disabled=!routePoints.length;$('route-undo').disabled=!routePoints.length;$('route-finish').disabled=!routePicking||routePoints.length<2;updateManualRoute()};
$('route-clear').onclick=()=>clearRoute();
$('route-info-clear').onclick=()=>clearRoute();
$('route-margin').onchange=()=>{
 if(routeMode!=='automatic'||!routePoints.length)return;
 if(routePoints.length===2){routeResult=null;routePanel.update();cancelRouteDepth();$('route-distance').hidden=true;$('route-meta').hidden=true;calculateRoute();return}
 const point=routePoints[0];routeRequest++;routeController?.abort();routePoints=[];routePicking=true;routePick(point);
};
function updateManualRoute(){
 const distance=routePoints.slice(1).reduce((sum,p,i)=>sum+ChartRouting.distanceNm(routePoints[i],p),0);
 routeResult=routePoints.length>1?{coords:routePoints.map(p=>[...p]),distance}:null;
 routeMessage(routePoints.length<2?(routePicking?'Select '+(routePoints.length?'the next':'the first')+' route point on the chart.':'Route has fewer than two points.'):(routePicking?'Select more points or finish.':''));
 $('route-distance').hidden=routePoints.length<2;if(routePoints.length>1)routeDistance(distance);else{routePanel.update();flight.bind()}updateManualDepth();draw();
}
async function routePick(point){
 if(!meta||!point.every(Number.isFinite)||Math.abs(point[0])>180||Math.abs(point[1])>(routeMode==='manual'?85:80))return;
 if(routePoints.length>=ChartVoyages.MAX_POINTS){routeMessage('A maximum of 2,000 points is supported.');return}
 routePoints.push(point);$('route-clear').disabled=false;draw();
 if(routeMode==='manual'){$('route-undo').disabled=false;$('route-finish').disabled=routePoints.length<2;updateManualRoute();return}
 const index=routePoints.length-1,name=(index===0?!routeReverse:routeReverse)?'Start':'Destination',request=++routeRequest;
 routePicking=false;routeController?.abort();routeController=new AbortController();routeMessage(`Checking ${name.toLowerCase()} point…`);
 try{
  const bbox=ChartRouting.bounds(point,point);
  const response=await fetch(`/api/features?chart=${encodeURIComponent(selectedChart)}&bbox=${bbox.join(',')}&bits=24&fishing=0&compact=1`,{signal:routeController.signal});
  const data=await response.json();if(request!==routeRequest)return;
  if(!response.ok)throw Error(data.error||'Could not read chart data.');
  if(data.coverage_clipped)throw Error('The area around this point extends beyond chart coverage.');
  if(data.warnings?.length||!data.features?.length||data.stats?.overview_cache||!Number.isFinite(data.stats?.effective_bits)||data.stats.effective_bits<22)throw Error('Chart detail is incomplete at this point.');
  try{ChartRouting.buildRoute(data.features,bbox,point,point,()=>document.createElement('canvas'),Number($('route-margin').value))}
  catch(e){if(/Start or destination is too close/.test(e.message))throw Error(`${name} is too close to land or a mapped obstacle.`);throw e}
  if(index===0){routePicking=true;routeMessage(`Select a ${routeReverse?'start':'destination'} on the chart.`);return}
  if(routeReverse){routePoints.reverse();routeReverse=false}
  $('route-start').setAttribute('aria-pressed','false');calculateRoute();
 }catch(e){
  if(e.name==='AbortError'||request!==routeRequest)return;
  routePoints.pop();$('route-clear').disabled=!routePoints.length;routePicking=true;
  routeMessage(`${e.message} Select another ${name.toLowerCase()} point.`);draw();
 }
}
async function loadRouteFeatures(bbox,chart,signal,progress=()=>{}){
  if(bbox[2]-bbox[0]>4||bbox[3]-bbox[1]>2)throw Error('Chart detail is incomplete for this area; choose another chart or plan shorter legs.');
  let resolvedChart=null,title='',reads=0;const all=[],seen=new Set(),pending=[{box:bbox,depth:0}];
  while(pending.length){
   if(++reads>512)throw Error('Route area requires too many chart reads; plan shorter legs.');
   const {box,depth}=pending.pop();
   const response=await fetch(`/api/features?chart=${encodeURIComponent(resolvedChart||chart)}&bbox=${box.join(',')}&bits=24&fishing=0&compact=1`,{signal});
   const data=await response.json();if(!response.ok)throw Error(data.error||'Could not read chart data.');
   if(!resolvedChart){resolvedChart=data.chart_id;title=data.chart_title}
   if(!resolvedChart||data.chart_id!==resolvedChart)throw Error('Chart changed while reading the route area.');
   if(data.coverage_clipped)throw Error('No single chart covers the entire route area. Try shorter legs.');
   if(data.stats?.overview_cache||!Number.isFinite(data.stats?.effective_bits)||data.stats.effective_bits<22){
    if(depth>=5)throw Error('Chart detail is incomplete for this area; choose another chart or plan shorter legs.');
    const [w,s,e,n]=box,mx=(w+e)/2,my=(s+n)/2;
    pending.push(...[[w,s,mx,my],[mx,s,e,my],[w,my,mx,n],[mx,my,e,n]].map(box=>({box,depth:depth+1})));
    continue;
   }
   if(data.warnings?.length||!data.features?.length)throw Error('Chart detail is incomplete for this area; choose another chart or plan shorter legs.');
   for(const f of data.features){const key=JSON.stringify([f.kind,f.type,f.tile,f.label,f.depth_m,f.coords]);if(!seen.has(key)){seen.add(key);all.push(f)}}
   if(all.length>150000)throw Error('Route area requires too many chart reads; plan shorter legs.');
   if(pending.length)progress(reads);
  }
  return {features:all,title,chart:resolvedChart};
}
async function calculateRoute(changed=false){
 const reference=changed?routeResult:null;
 routeLoading=true;profile.clear();flight.bind();
 const request=++routeRequest,chart=selectedChart,points=routePoints.map(p=>[...p]),margin=Number($('route-margin').value);routeController?.abort();routeController=new AbortController();cancelRouteDepth();routeMessage('Reading chart data for the route…');
 try{
  const bbox=ChartRouting.bounds(...points);
  const data=await loadRouteFeatures(bbox,chart,routeController.signal,reads=>{if(request===routeRequest)routeMessage(`Reading chart data for the route… ${reads} areas checked`)});
  if(request!==routeRequest)return;
  routeMessage('Calculating experimental route…');await new Promise(resolve=>requestAnimationFrame(resolve));if(request!==routeRequest)return;
  routeResult=ChartRouting.buildRoute(data.features,bbox,points[0],points[1],()=>document.createElement('canvas'),margin);
  routeLoading=false;routeChart=data.chart;
  routeWarning(changed?'Recalculated on the new chart. Check the updated route.':'');
  routeMessage('');routeDistance(routeResult.distance,`${data.title} · margin ${margin} m · grid ${Math.ceil(routeResult.cell)} m`);showRouteDepth(data.features,routeResult.coords);draw();
 }catch(e){
  if(e.name==='AbortError'||request!==routeRequest)return;
  routeLoading=false;routeResult=reference;routeMessage(e.message);
  if(changed)routeWarning(reference?'Recalculation failed. The dashed line is the previous route.':'Recalculation failed. Start and destination kept.');
  if(!reference)routePanel.update();
  draw();
 }
}
function setPerspective(delay=0){
 if(perspective&&compare.active)compare.stop();
 if(perspective)terrainLayer.prepare();
 shell.perspective(perspective);
 pitch=perspective?Number($('pitch').value):0;rendered=null;resizeCanvas();
 $('view-3d').setAttribute('aria-pressed',String(perspective));$('view-tilt').hidden=!perspective;$('view-note').hidden=!perspective;
 $('relief-controls').hidden=!perspective;
 $('pitch-value').textContent=`${$('pitch').value}°`;uiAttr('pitch','aria-valuetext',`${$('pitch').value} degrees`);
 uiAttr(canvas,'aria-label',perspective?'Chart in 3D perspective: drag to pan, right-drag to rotate and tilt, scroll to zoom':'Chart with pan and zoom');
 if(delay)preview();else draw();
 schedule(delay);
}
$('view-3d').onclick=()=>{perspective=!perspective;if(!perspective&&!boat.courseUp)yaw=0;setPerspective()};
$('view-2d').onclick=()=>{if(perspective){perspective=false;setPerspective()}};
$('pitch').oninput=()=>setPerspective(60);
$('north').onclick=()=>{boat.north();yaw=0;if(boat.locked)boat.align();else{draw();schedule(0)}};
const speedConfirm=$('speed-confirm');let pendingSpeedLayer=null;
document.querySelectorAll('[data-layer]').forEach(e=>e.onchange=()=>{
 if(e.checked&&(e.dataset.layer==='speedAreas'||e.dataset.layer==='experimentalSpeedAreas')){
  e.checked=false;pendingSpeedLayer=e;
  const experimental=e.dataset.layer==='experimentalSpeedAreas';
  uiText($('speed-confirm-title'),experimental?'Experimental speed limits':'Speed limit areas');
  $('speed-confirm-message').textContent=$(experimental?'experimental-speed-warning':'speed-warning').textContent;
  speedConfirm.showModal();return;
 }
 layers[e.dataset.layer]=e.checked;if(e.dataset.layer==='fishing'){schedule(0)}else draw();
});
$('speed-accept').onclick=()=>{if(pendingSpeedLayer){pendingSpeedLayer.checked=true;layers[pendingSpeedLayer.dataset.layer]=true;schedule(0)}speedConfirm.close()};
$('speed-cancel').onclick=()=>speedConfirm.close();
speedConfirm.addEventListener('close',()=>{if(pendingSpeedLayer)pendingSpeedLayer.focus();pendingSpeedLayer=null});
new ResizeObserver(()=>{
 const r=canvas.getBoundingClientRect(),changed=r.width!==width||r.height!==height;
 if(!changed&&canvas.width===Math.round(width*canvasRatio())&&canvas.height===Math.round(height*canvasRatio()))return;
 width=r.width;height=r.height;resizeCanvas();draw();
 if(changed&&meta&&viewReady)schedule(65);
}).observe(canvas);
async function selectChart(id,initial=false){
 boat.pause();$('locate').disabled=!boat.active;
 suspendRoute();compare.stop();imagery.clear();ahead.clear();
 photoLayer.clear();
 terrainLayer.clear();
 stopOverviewWait();
 clearSearch();searchInput.disabled=true;
 const generation=++metadataSequence;pending(true);clearTimeout(timer);selectedChart=id;selectedOverlays.clear();features=[];speedAreas=[];experimentalSpeedAreas=[];hits.clear();rendered=null;$('tooltip').hidden=true;$('empty').hidden=true;$('active-chart').textContent='';
 const previous=initial||!viewReady?null:viewport();meta=null;draw();uiText($('source'),'Loading selected chart…');$('chart-overlays').replaceChildren();
 try{const response=await fetch(`/api/metadata?chart=${encodeURIComponent(id)}`);const data=await response.json();if(generation!==metadataSequence)return;if(!response.ok)throw Error(data.error);meta=data;uiText($('source'),'User-supplied chart');
  $('limitations').replaceChildren();for(const text of [...meta.limitations,...meta.warnings]){const li=document.createElement('li');uiText(li,text);$('limitations').append(li)}
  const entry=catalog.find(c=>c.id===id);uiText($('chart-support'),id==='auto'?'Automatically selects one supported base chart for this view.':entry?.status==='partial'?'Partial support — see limitations.':'Chart plane · 2D and 3D perspective');
  for(const overlay of catalog.filter(c=>c.role==='overlay'&&c.companion_of===id&&c.status!=='unreadable')){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.dataset.overlay=overlay.id;input.onchange=()=>{if(input.checked)selectedOverlays.add(overlay.id);else selectedOverlays.delete(overlay.id);schedule(0)};label.append(input,document.createTextNode(overlay.title));$('chart-overlays').append(label)}
  searchInput.disabled=false;$('locate').disabled=false;boat.sync();resumeRoute();
  if(initial&&initialUrlView){center=initialUrlView.center;scale=initialUrlView.scale;perspective=initialUrlView.perspective;pitch=perspective?initialUrlView.pitch:0;yaw=initialUrlView.yaw;if(perspective)$('pitch').value=String(pitch);viewReady=true;setPerspective();return}
  const b=meta.coverage_bbox,overlaps=previous&&previous[0]<=b[2]&&previous[2]>=b[0]&&previous[1]<=b[3]&&previous[3]>=b[1];if(!initial&&overlaps){draw();schedule(0)}else fit();
 }catch(e){if(generation!==metadataSequence)return;setLoading(false);if(routeMode)routeWarning('Chart unavailable. Route kept without a new check.');uiText($('status'),'Could not select chart');uiText('source',e.message);}
}
$('chart-select').onchange=e=>selectChart(e.target.value);
(async()=>{try{const response=await fetch('/api/charts');if(!response.ok)throw Error('Could not read chart catalog');const data=await response.json();catalog=data.charts;const select=$('chart-select');select.replaceChildren();const auto=document.createElement('option');auto.value='auto';uiText(auto,'All / Auto');select.append(auto);for(const chart of catalog){const option=document.createElement('option');option.value=chart.id;const suffix=(chart.role==='overlay'?' · supplementary layer':'')+(chart.status==='unreadable'?' · unavailable':'');if(suffix)uiText(option,'{title}'+suffix,{title:chart.title});else option.textContent=chart.title;option.disabled=chart.status==='unreadable'||chart.role==='overlay';select.append(option)}const requested=new URLSearchParams(location.search).get('chart');select.value=[...select.options].some(o=>o.value===requested&&!o.disabled)?requested:'auto';await selectChart(select.value,true)}catch(e){setLoading(false);uiText($('status'),'Startup error');uiText('source',e.message)}})();

// Indexing runs at server startup. Once it finishes, recheck on an active
// chart read or return to the tab instead of waking an idle phone every 2 s.
let buildPoll,checkingBuild=false,lastBuildCheck=-Infinity;
async function updateBuildStatus(maxAge=60000){
 if(document.hidden||checkingBuild||performance.now()-lastBuildCheck<maxAge)return;
 clearTimeout(buildPoll);checkingBuild=true;
 let retry=15000;
 try{const response=await fetch('/api/build-status',{cache:'no-store'});if(!response.ok)return;const state=await response.json();
  const active=[];if(state.search)active.push('search index');if(state.overview)active.push('overview');
  uiText($('build-status-text'),active.length?'Building '+active.join(' and ')+'…':'');$('build-status').hidden=!active.length;
  retry=active.length?2000:0;
 }catch{}finally{
  checkingBuild=false;lastBuildCheck=performance.now();
  if(retry&&!document.hidden)buildPoll=setTimeout(()=>updateBuildStatus(0),retry);
 }
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
  clearTimeout(buildPoll);clearTimeout(overviewPoll);overviewPoll=null;
 }else{
  updateBuildStatus(0);
  if(waitingOverview)waitForOverview(waitingOverview);
 }
});
updateBuildStatus(0);
