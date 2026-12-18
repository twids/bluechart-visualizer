/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartPhotos={create({map,screen,getBounds}){
 const {set,attr}=ChartI18n;
 const toggle=document.getElementById('show-photos'),status=document.getElementById('photo-status'),list=document.getElementById('photo-list');
 const dialog=document.getElementById('photo-dialog'),picture=document.getElementById('photo-image'),caption=document.getElementById('photo-caption');
 const markers=document.createElement('div');markers.id='photo-markers';map.append(markers);
 let chart=null,photoChart=null,photos=[],generation=0,controller=null,groups=[],group=[],active=0,returnFocus=null;
 const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg');
 const body=document.createElementNS(ns,'path'),lens=document.createElementNS(ns,'circle');
 icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
 body.setAttribute('d','M3 7h4l2-3h6l2 3h4v13H3z');
 lens.setAttribute('cx','12');lens.setAttribute('cy','13');lens.setAttribute('r','4');
 icon.append(body,lens);
 function imageUrl(photo,thumbnail=false){return `/api/photo?chart=${encodeURIComponent(photoChart)}&tile=${encodeURIComponent(photo.tile)}&image=${photo.image}${thumbnail?'&thumbnail=1':''}`}
 function show(index){
  active=index;const photo=group[active];if(!photo)return;
  if(photo.label)document.getElementById('photo-title').textContent=photo.label;
  else set('photo-title','Harbour photograph');
  set(caption,photo.perspective?'Perspective aerial photo · {i} of {n}':'Overhead aerial photo · {i} of {n}',{i:active+1,n:group.length});
  document.getElementById('photo-previous').disabled=active===0;document.getElementById('photo-next').disabled=active===group.length-1;
  if(photo.label)attr(picture,'alt',photo.perspective?'Perspective photograph of {label}':'Overhead photograph of {label}',{label:photo.label});
  else attr(picture,'alt',photo.perspective?'Perspective photograph of this location':'Overhead photograph of this location');
  picture.hidden=true;set('photo-loading','Loading photograph…');
  picture.style.width='';picture.classList.remove('photo-zoomed');
  picture.onload=()=>{picture.hidden=false;document.getElementById('photo-loading').textContent=''};
  picture.onerror=()=>set('photo-loading','Could not load this photograph. Select another image or try again.');
  picture.src=imageUrl(photo);
  const strip=document.getElementById('photo-thumbnails');strip.replaceChildren();
  group.forEach((p,i)=>{const button=document.createElement('button'),img=document.createElement('img');button.type='button';attr(button,'aria-label','Photograph {n}',{n:i+1});button.setAttribute('aria-pressed',String(i===active));img.alt='';img.loading='lazy';img.src=imageUrl(p,true);button.append(img);button.onclick=()=>show(i);strip.append(button)});
 }
 function open(items,button,id=chart){photoChart=id;group=items;returnFocus=button;show(0);dialog.showModal()}
 document.getElementById('photo-close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{picture.removeAttribute('src');picture.hidden=true;document.getElementById('photo-thumbnails').replaceChildren();returnFocus?.focus({preventScroll:true})});
 document.getElementById('photo-previous').onclick=()=>show(active-1);document.getElementById('photo-next').onclick=()=>show(active+1);
 document.getElementById('photo-retry').onclick=()=>show(active);
 document.getElementById('photo-zoom').onclick=()=>{const zoomed=picture.classList.toggle('photo-zoomed');picture.style.width=zoomed?`${picture.naturalWidth*1.5}px`:''};
 dialog.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'&&active>0){e.preventDefault();show(active-1)}if(e.key==='ArrowRight'&&active<group.length-1){e.preventDefault();show(active+1)}});
 function draw(){
  markers.hidden=!toggle.checked;
  if(markers.hidden||!markers.childElementCount)return;
  // Read layout once before repositioning the markers.
  const w=map.clientWidth,h=map.clientHeight;
  for(const node of markers.children){
   const [x,y]=screen(node.photo.coordinates);
   node.hidden=!Number.isFinite(x)||x<14||x>w-14||y<14||y>h-14;
   if(!node.hidden){node.style.left=`${x}px`;node.style.top=`${y}px`}
  }
 }
 function render(){
  markers.replaceChildren();list.replaceChildren();groups=[];
  for(const photo of photos){let entry=groups.find(g=>g[0].label===photo.label&&Math.hypot(g[0].coordinates[0]-photo.coordinates[0],g[0].coordinates[1]-photo.coordinates[1])<.01);if(entry)entry.push(photo);else groups.push([photo])}
  for(const items of groups){
   const p=items[0],button=document.createElement('button');button.type='button';button.className='photo-marker';button.photo=p;button.append(icon.cloneNode(true));
   const n=items.length,label=p.label;
   attr(button,'aria-label',label?'Open aerial photos of {label}':'Open aerial photos of this location',{label});
   attr(button,'title',label?(n===1?'{label} · {n} photo':'{label} · {n} photos'):(n===1?'Harbour · {n} photo':'Harbour · {n} photos'),{label,n});
   button.onclick=()=>open(items,button);markers.append(button);
   const row=document.createElement('li'),link=document.createElement('button');link.type='button';
   if(label)link.textContent=`${label} (${n})`;else set(link,'Harbour ({n})',{n});
   link.onclick=()=>open(items,link);row.append(link);list.append(row);
  }draw();
 }
 async function load(id,bounds=getBounds()){
  if(chart!==id){if(dialog.open)dialog.close();photos=[];render()}
  chart=id;const request=++generation;controller?.abort();
  if(!toggle.checked||!id){photos=[];render();return}
  controller=new AbortController();set(status,'Finding photographs…');
  try{
   const response=await fetch(`/api/photos?chart=${encodeURIComponent(id)}&bbox=${bounds.join(',')}`,{signal:controller.signal});
   const data=await response.json();if(request!==generation)return;if(!response.ok)throw Error(data.error||'Photo lookup failed');
   chart=data.chart_id;photos=data.photos;render();
   if(!data.in_view)set(status,data.total?'No photographs in this view.':'No embedded photographs in this chart.');
   else if(data.in_view===1)set(status,'1 photo in this area.');
   else set(status,data.truncated?'{n} photos in this area · zoom in to see more.':'{n} photos in this area.',{n:data.in_view});
  }catch(e){if(request!==generation||e.name==='AbortError')return;photos=[];render();set(status,'Photographs unavailable for this view.')}
 }
 function clear(){++generation;controller?.abort();photos=[];chart=null;render();if(dialog.open)dialog.close();set(status,'Photographs appear at camera markers.')}
 toggle.onchange=()=>{if(!toggle.checked){++generation;controller?.abort();photos=[];render();list.hidden=true;set(status,'Photographs hidden.');if(dialog.open)dialog.close()}else{list.hidden=false;if(chart)load(chart)}};
 return {load,draw,clear,openPhotos:(id,items,button)=>open(items,button,id)};
}};
