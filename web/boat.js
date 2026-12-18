/* SPDX-License-Identifier: GPL-3.0-only */
'use strict';
const ChartBoat=(()=>{
  const routing=typeof module==='object'&&module.exports?require('./routing.js'):ChartRouting;
  const voyages=typeof module==='object'&&module.exports?require('./voyages.js'):ChartVoyages;
  const MAX_AGE=20000,MAX_ACCURACY=100,MIN_MOTION=.5,RECOVERY_MS=3000;
  const rad=Math.PI/180;
  const turn=(from,to)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));

  // A phone can supply a ground track independently of its orientation.
  // When either field is missing, use only a recent displacement large
  // enough to clear both position errors. Never infer speed from jitter.
  function readFix(position,history=[],now=Date.now()){
    const {longitude,latitude,accuracy,speed,heading}=position.coords;
    const time=position.timestamp;
    if(!Number.isFinite(longitude)||Math.abs(longitude)>180||
       !Number.isFinite(latitude)||Math.abs(latitude)>=85||
       !Number.isFinite(accuracy)||accuracy<0||!Number.isFinite(time)||
       time>now+1000||now-time>=MAX_AGE||time<=history.at(-1)?.time)return null;
    const point=[longitude,latitude];
    const fix={point,accuracy,time,course:null,knots:null,estimatedCourse:false,estimatedSpeed:false};
    if(accuracy>MAX_ACCURACY)return fix;
    let mps=Number.isFinite(speed)&&speed>=0?speed:null;
    const hasCourse=Number.isFinite(heading)&&heading>=0&&heading<360;
    let derived=null;
    if((mps===null||!hasCourse&&mps>=MIN_MOTION)&&accuracy<=50){
      for(let i=history.length-1;i>=0;i--){
        const other=history[i],seconds=(time-other.time)/1000;
        if(seconds>MAX_AGE/1000)break;
        if(seconds<1||other.accuracy>50)continue;
        const metres=routing.distanceNm(other.point,point)*1852;
        // A stopped device must not inherit motion from an older leg.
        if(mps===null&&(metres<.1||seconds>=3&&metres<1.5))return fix;
        if(metres<Math.max(6,accuracy+other.accuracy))continue;
        const rate=metres/seconds;
        if(rate>65)break;
        if(mps===null){mps=rate;fix.estimatedSpeed=true}
        if(rate>=MIN_MOTION)derived=voyages.bearing(other.point,point);
        break;
      }
    }
    if(mps!==null)fix.knots=mps*3600/1852;
    if(mps===null||mps>=MIN_MOTION){
      fix.course=hasCourse?heading:derived;
      fix.estimatedCourse=!hasCourse&&derived!==null;
    }
    return fix;
  }

  // Project a short forward step through the same tilted, rotated camera
  // as the chart. Subtracting yaw alone would skew bearings in 3D.
  function screenCourse(camera,p,course){
    const a=course*rad,step=1/camera.scale;
    const [x,y]=camera.screen(p);
    const [u,v]=camera.screen([p[0]+step*Math.sin(a),p[1]+step*Math.cos(a)]);
    return Math.atan2(u-x,y-v)/rad;
  }

  function create({camera,project,coverage,beforeFollow,apply,refresh}){
    const $=id=>document.getElementById(id);
    const {set,attr}=ChartI18n;
    const locate=$('locate'),panel=$('boat-panel'),marker=$('location-marker');
    const status=$('location-status'),follow=$('boat-follow'),close=$('location-stop');
    const north=$('boat-north'),courseUp=$('boat-course-up');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    new ResizeObserver(()=>{
      if(!panel.hidden)$('map').style.setProperty('--boat-height',panel.offsetHeight+'px');
    }).observe(panel);
    let active=false,following=false,orient=false,initial=false,watch=null,generation=0;
    let fix=null,history=[],expiry=null,animation=null,problem='',lastTime=0,held=false;
    const usable=()=>fix!==null&&fix.accuracy<=MAX_ACCURACY;
    const inside=()=>{
      if(!usable())return false;
      const bounds=coverage();
      if(!bounds)return false;
      const [x,y]=fix.point;
      return x>=bounds[0]&&x<=bounds[2]&&y>=bounds[1]&&y<=bounds[3];
    };
    const locked=()=>active&&following&&inside();
    function label(node,key){
      attr(node,'title',key);attr(node,'aria-label',key);
    }
    function display(){
      panel.hidden=!active&&!problem;
      locate.setAttribute('aria-pressed',String(active));
      label(locate,active?'Stop showing my location':'Follow my boat');
      label(close,active?'Stop showing my location':'Dismiss');
      $('boat-readings').hidden=$('boat-controls').hidden=!active;
      follow.setAttribute('aria-pressed',String(following));
      set(follow.querySelector('span'),following?'Following':'Follow boat');
      label(follow,following?'Pause following':'Follow boat');
      north.setAttribute('aria-pressed',String(!orient));
      courseUp.setAttribute('aria-pressed',String(orient));
      const speed=fix?.knots,course=fix?.course;
      const k=Number.isFinite(speed)?speed.toFixed(1):null;
      $('boat-speed').textContent=k===null?'—':(fix.estimatedSpeed?'≈':'')+
        (ChartI18n.language==='sv'?k.replace('.',','):k)+' kn';
      $('boat-course').textContent=Number.isFinite(course)?
        (fix.estimatedCourse?'≈':'')+String(Math.round(course)%360).padStart(3,'0')+'°':'—';
      $('boat-accuracy').textContent=fix?'±'+Math.ceil(fix.accuracy)+' m':'—';
      panel.dataset.signal=!fix?'waiting':!usable()?'weak':!inside()?'outside':'live';
      let text=problem;
      if(!text&&active){
        if(!fix)text='Finding your location…';
        else if(!usable())text='Low accuracy. Waiting for a better position.';
        else if(!inside())text='Your position is outside this chart.';
        else if(following&&orient&&course===null)text='Waiting for a reliable course in motion.';
      }
      if(text)set(status,text);
      status.hidden=!text;
      draw();
    }
    function draw(){
      if(!usable()){marker.hidden=true;return}
      const c=camera(),p=project(fix.point),[x,y]=c.screen(p);
      marker.hidden=!Number.isFinite(x+y)||x<0||y<0||x>c.width||y>c.height;
      if(marker.hidden)return;
      marker.style.left=x+'px';marker.style.top=y+'px';
      marker.dataset.moving=String(fix.course!==null);
      if(fix.course!==null)marker.style.setProperty('--course',screenCourse(c,p,fix.course)+'deg');
    }
    function interrupt(){
      if(animation===null)return;
      cancelAnimationFrame(animation);
      animation=null;
      const current=camera();
      apply(current.center,current.scale,current.yaw,true);
    }
    function centre(force=false,delay=0){
      if(!locked()||held||document.hidden)return;
      if(animation!==null&&!force)return;
      interrupt();
      const c=camera(),start=c.center,end=project(fix.point),nextScale=initial?Math.max(20000,c.scale):c.scale;
      const angle=orient?(fix.course===null?c.yaw:fix.course*rad):0;
      const delta=turn(c.yaw,angle),pixels=Math.hypot(end[0]-start[0],end[1]-start[1])*c.scale;
      const first=initial;initial=false;
      const finish=()=>{
        apply(end,nextScale,angle,true,delay);
        refresh(force||first,delay);
      };
      if(force||first||reduced.matches||pixels>Math.min(c.width,c.height)*.45||Math.abs(delta)>Math.PI/2){
        finish();return;
      }
      if(pixels<.5&&Math.abs(delta)<.002){draw();return}
      const startTime=performance.now(),sample=fix;
      function step(now){
        if(!locked()){animation=null;return}
        const t=Math.max(0,Math.min(1,(now-startTime)/220));
        if(t===1){
          animation=null;finish();
          if(fix!==sample)centre();
          return;
        }
        const u=t*t*(3-2*t);
        apply(start.map((v,i)=>v+(end[i]-v)*u),c.scale,c.yaw+delta*u,false);
        animation=requestAnimationFrame(step);
      }
      animation=requestAnimationFrame(step);
    }
    function pause(){
      if(!following)return;
      interrupt();following=false;display();
    }
    function resume(up=orient){
      if(!active)return;
      interrupt();beforeFollow();following=true;orient=up;display();centre(true);
    }
    function clearFix(recovering=false){
      interrupt();clearTimeout(expiry);fix=null;
      // Some providers briefly report POSITION_UNAVAILABLE between fixes.
      // Hide all live readings at once, but allow a fresh measurement to
      // use recent displacements. Repeated errors cannot extend the window.
      const remaining=recovering&&history.length?history.at(-1).time+RECOVERY_MS-Date.now():0;
      if(remaining>0)expiry=setTimeout(()=>{history=[]},remaining);
      else history=[];
    }
    function unavailable(message,recovering=false){
      clearFix(recovering);problem=message;display();
    }
    function receive(position){
      const next=readFix(position,history);
      if(!next||next.time<=lastTime)return;
      lastTime=next.time;
      clearTimeout(expiry);
      problem='';fix=next;
      if(!usable()||next.knots!==null&&next.knots<MIN_MOTION*3600/1852)history=[];
      if(usable()){
        history.push(next);
        history=history.filter(f=>next.time-f.time<=MAX_AGE).slice(-64);
      }
      expiry=setTimeout(()=>unavailable('Position out of date. Waiting for a new fix.'),Math.max(0,MAX_AGE+next.time-Date.now()));
      display();
      if(locked())centre();else interrupt();
    }
    function unwatch(){
      generation++;
      if(watch!==null)navigator.geolocation.clearWatch(watch);
      watch=null;
    }
    function stop(message=''){
      active=following=orient=initial=false;
      unwatch();lastTime=0;
      unavailable(message);
    }
    function start(){
      if(!window.isSecureContext||!navigator.geolocation){
        stop('Location requires a secure connection (HTTPS or localhost) and browser support.');
        return;
      }
      const id=++generation;
      active=true;problem='';display();
      try{
        watch=navigator.geolocation.watchPosition(position=>{
          if(id===generation)receive(position);
        },error=>{
          if(id!==generation)return;
          if(error.code===1)stop('Location access denied. Allow location in your browser settings to try again.');
          else if(error.code===3)unavailable('Location request timed out; still trying…');
          else unavailable('Location unavailable; still trying…',error.code===2);
        },{enableHighAccuracy:true,maximumAge:2000,timeout:15000});
      }catch{stop('Location access denied. Allow location in your browser settings to try again.')}
    }
    locate.onclick=()=>{
      if(active){stop();return}
      initial=following=true;orient=false;
      beforeFollow();start();
    };
    close.onclick=()=>{stop();locate.focus({preventScroll:true})};
    follow.onclick=()=>following?pause():resume();
    north.onclick=()=>resume(false);
    courseUp.onclick=()=>resume(true);
    document.addEventListener('chartlanguagechange',()=>{if(active||problem)display()});
    document.addEventListener('visibilitychange',()=>{
      if(!active)return;
      if(document.hidden){unwatch();clearFix();display()}
      else if(watch===null)start();
    });
    window.addEventListener('pagehide',()=>{if(active)stop()});
    return {
      draw,pause,stop,align:delay=>centre(true,delay),
      sync(){if(active)display()},
      hold(value){held=value;if(value)interrupt()},
      north(){if(active){orient=false;interrupt();display()}},
      get active(){return active},
      get following(){return following},
      get locked(){return locked()},
      get courseUp(){return following&&orient}
    };
  }
  return {create,readFix,screenCourse,turn,MAX_AGE};
})();
if(typeof module!=='undefined')module.exports=ChartBoat;
