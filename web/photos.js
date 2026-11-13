/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartPhotos={create({map,screen,getBounds}){
 const toggle=document.getElementById('show-photos'),status=document.getElementById('photo-status'),list=document.getElementById('photo-list');
 const dialog=document.getElementById('photo-dialog'),picture=document.getElementById('photo-image'),caption=document.getElementById('photo-caption');
 const markers=document.createElement('div');markers.id='photo-markers';map.append(markers);
 let chart=null,photoChart=null,photos=[],generation=0,controller=null,groups=[],group=[],active=0,returnFocus=null;
 const icon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>';
 function imageUrl(photo,thumbnail=false){return `/api/photo?chart=${encodeURIComponent(photoChart)}&tile=${encodeURIComponent(photo.tile)}&image=${photo.image}${thumbnail?'&thumbnail=1':''}`}
 function show(index){
  active=index;const photo=group[active];if(!photo)return;
  document.getElementById('photo-title').textContent=photo.label||'Harbour photograph';
  caption.textContent=`${photo.perspective?'Perspective aerial photo':'Overhead aerial photo'} · ${active+1} of ${group.length}`;
  document.getElementById('photo-previous').disabled=active===0;document.getElementById('photo-next').disabled=active===group.length-1;
  picture.alt=`${photo.perspective?'Perspective':'Overhead'} photograph of ${photo.label||'this location'}`;
  picture.hidden=true;document.getElementById('photo-loading').textContent='Loading photograph…';
  picture.style.width='';picture.classList.remove('photo-zoomed');
  picture.onload=()=>{picture.hidden=false;document.getElementById('photo-loading').textContent=''};
  picture.onerror=()=>{document.getElementById('photo-loading').textContent='Could not load this photograph. Select another image or try again.'};
  picture.src=imageUrl(photo);
  const strip=document.getElementById('photo-thumbnails');strip.replaceChildren();
  group.forEach((p,i)=>{const button=document.createElement('button'),img=document.createElement('img');button.type='button';button.setAttribute('aria-label',`Photograph ${i+1}`);button.setAttribute('aria-pressed',String(i===active));img.alt='';img.loading='lazy';img.src=imageUrl(p,true);button.append(img);button.onclick=()=>show(i);strip.append(button)});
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
  for(const node of markers.children){const [x,y]=screen(node.photo.coordinates);node.hidden=!Number.isFinite(x)||x<14||x>map.clientWidth-14||y<14||y>map.clientHeight-14;node.style.left=`${x}px`;node.style.top=`${y}px`}
 }
 function render(){
  markers.replaceChildren();list.replaceChildren();groups=[];
  for(const photo of photos){let entry=groups.find(g=>g[0].label===photo.label&&Math.hypot(g[0].coordinates[0]-photo.coordinates[0],g[0].coordinates[1]-photo.coordinates[1])<.01);if(entry)entry.push(photo);else groups.push([photo])}
  for(const items of groups){
   const p=items[0],button=document.createElement('button');button.type='button';button.className='photo-marker';button.photo=p;button.innerHTML=icon;
   button.setAttribute('aria-label',`Open aerial photos of ${p.label||'this location'}`);button.title=`${p.label||'Harbour'} · ${items.length} photo${items.length===1?'':'s'}`;button.onclick=()=>open(items,button);markers.append(button);
   const row=document.createElement('li'),link=document.createElement('button');link.type='button';link.textContent=`${p.label||'Harbour'} (${items.length})`;link.onclick=()=>open(items,link);row.append(link);list.append(row);
  }draw();
 }
 async function load(id,bounds=getBounds()){
  if(chart!==id){if(dialog.open)dialog.close();photos=[];render()}
  chart=id;const request=++generation;controller?.abort();
  if(!toggle.checked||!id){photos=[];render();return}
  controller=new AbortController();status.textContent='Finding photographs…';
  try{
   const response=await fetch(`/api/photos?chart=${encodeURIComponent(id)}&bbox=${bounds.join(',')}`,{signal:controller.signal});
   const data=await response.json();if(request!==generation)return;if(!response.ok)throw Error(data.error||'Photo lookup failed');
   chart=data.chart_id;photos=data.photos;render();
   status.textContent=data.in_view?`${data.in_view} photos in this area${data.truncated?' · zoom in to see more':''}.`:data.total?'No photographs in this view.':'No embedded photographs in this chart.';
  }catch(e){if(request!==generation||e.name==='AbortError')return;photos=[];render();status.textContent='Photographs unavailable for this view.'}
 }
 function clear(){++generation;controller?.abort();photos=[];chart=null;render();if(dialog.open)dialog.close();status.textContent='Photographs appear at camera markers.'}
 toggle.onchange=()=>{if(!toggle.checked){++generation;controller?.abort();photos=[];render();list.hidden=true;status.textContent='Photographs hidden.';if(dialog.open)dialog.close()}else{list.hidden=false;if(chart)load(chart)}};
 return {load,draw,clear,openPhotos:(id,items,button)=>open(items,button,id)};
}};
