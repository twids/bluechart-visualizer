/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
// An illustrative camera preview. Playback time is independent of trip speed.
const ChartFlight={create({camera,project,onEnter,onExit,onPause,apply,refresh,ready}){
  const $=id=>document.getElementById(id);
  const bar=$('flight'),range=$('flight-position'),toggle=$('flight-play'),marker=$('flight-marker');
  const {set,attr}=ChartI18n;
  let track=null,saved=null,playing=false,progress=0,frame=null,last=0;
  let heading=0,lastRead=null,forceRead=false,look=0,duration=0,nextFrame=0,lastState='';
  function bind(points){
    if(saved)stop();
    track=points?.length>1&&points.length<=ChartVoyages.MAX_POINTS?ChartProfileData.track(points):null;
    $('route-fly').hidden=$('flight-start').disabled=!track?.nm;
  }
  function status(){
    const state=playing?'Pause':progress>=1?'Replay':'Play';
    if(state!==lastState){
      lastState=state;set(toggle,state);toggle.setAttribute('aria-pressed',String(playing));
    }
    range.value=String(Math.round(progress*10000));
    const distance=(progress*track.nm).toFixed(2)+' / '+track.nm.toFixed(2)+' NM';
    if($('flight-distance').textContent!==distance){
      $('flight-distance').textContent=distance;attr(range,'aria-valuetext',distance);
    }
  }
  function place(){
    if(!saved)return;
    const c=camera(),p=project(track.at(track.nm*progress));
    const [x,y]=c.screen(p);
    marker.style.left=x+'px';marker.style.top=y+'px';
    marker.hidden=!Number.isFinite(x+y)||x<0||y<0||x>c.width||y>c.height;
  }
  function pose(dt,snap=false){
    const c=camera(),length=track.nm*1852,nm=progress*track.nm;
    const point=track.at(nm),ground=project(point),unit=TerrainGrid.metres(point[1]);
    const v=Math.max(.001,Math.min(look*.11,length*.08))/1852;
    const a=project(track.at(nm-v)),b=project(track.at(nm+v*1.6));
    let dx=b[0]-a[0];if(dx>180)dx-=360;if(dx< -180)dx+=360;
    const dy=b[1]-a[1];
    const target=Math.hypot(dx,dy)>1e-10?Math.atan2(dx,dy):(track.course(nm)||0)*Math.PI/180;
    const angle=Math.atan2(Math.sin(target-heading),Math.cos(target-heading));
    heading=snap?target:heading+angle*(1-Math.exp(-dt*5));
    const offset=Math.min(look*.2,(track.nm-nm)*1852*.5)/unit;
    const center=[ground[0]+Math.sin(heading)*offset,ground[1]+Math.cos(heading)*offset];
    const scale=Math.min(1400000,Math.max(3,unit*c.height/look));
    apply({center,scale,yaw:heading});
    status();
    const moved=!lastRead||Math.hypot(center[0]-lastRead.center[0],center[1]-lastRead.center[1])*scale>Math.min(c.height,c.width)*.14;
    if(moved||!lastRead||Math.abs(lastRead.yaw-heading)>.18||snap)forceRead=true;
    if(forceRead&&(ready()||snap)){
      lastRead={center,yaw:heading};forceRead=false;refresh();
    }
  }
  function tick(now){
    if(!playing||!saved)return;
    frame=requestAnimationFrame(tick);
    if(now+1<nextFrame)return;
    nextFrame=Math.max(nextFrame+1000/60,now);
    const dt=Math.max(0,Math.min(.15,(now-last)/1000));
    last=now;
    // Keep an uninitialised chart and a pending jump out of the animation.
    if(!lastRead||(!ready()&&forceRead))return;
    progress=Math.min(1,progress+dt*Number($('flight-rate').value)/duration);
    pose(dt);
    if(progress>=1)pause();
  }
  function pause(refine=true){
    if(!saved)return;
    const wasPlaying=playing;
    playing=false;cancelAnimationFrame(frame);frame=null;status();
    if(wasPlaying&&refine)onPause();
  }
  function play(){
    if(!saved||playing)return;
    if(progress>=1){progress=0;pose(0,true)}
    playing=true;last=nextFrame=performance.now();status();
    frame=requestAnimationFrame(tick);
  }
  function start(){
    if(saved||!track?.nm)return;
    saved=onEnter();bar.hidden=false;
    const length=track.nm*1852;
    look=Math.max(240,Math.min(4000,length*.35));
    duration=Math.max(14,Math.min(160,length/65));
    progress=0;lastRead=null;heading=0;
    pose(0,true);play();
  }
  function stop(restore=true){
    if(!saved)return;
    pause(false);const original=saved;saved=null;lastRead=null;
    bar.hidden=true;marker.hidden=true;
    onExit(restore?original:null);
  }
  $('route-fly').onclick=$('flight-start').onclick=start;
  $('flight-stop').onclick=()=>stop();
  toggle.onclick=()=>playing?pause():play();
  range.oninput=()=>{progress=range.valueAsNumber/10000;pause(false);pose(0,true)};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
  document.addEventListener('keydown',e=>{
    if(!saved||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'){e.preventDefault();stop()}
    else if(e.code==='Space'&&e.target===$('chart')){e.preventDefault();playing?pause():play()}
  });
  // A direct map gesture takes control at the current location. The stop
  // button instead goes back to the exact view from before preview.
  function takeControl(){if(saved)stop(false)}
  // The map's pointerdown handler also suppresses waypoint editing on takeover.
  $('chart').addEventListener('wheel',takeControl,{capture:true,passive:true});
  for(const id of ['view-2d','view-3d','pitch','north','reset','coverage','zoom-in','zoom-out',
    'locate','place-query','measure-start','pin-add','compare-start']){
    $(id).addEventListener('pointerdown',takeControl,true);
    $(id).addEventListener('click',takeControl,true);
  }
  return {bind,stop,place,get active(){return !!saved},get playing(){return playing}};
}};
