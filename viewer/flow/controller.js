import {makeFleet,place,palette,positionAt} from './fleet';
const $=id=>document.getElementById(id),all=s=>[...document.querySelectorAll(s)];
const fmt=v=>v==null?'—':v.toFixed(1),minsec=t=>{const s=Math.floor(t*5);return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')};
const names=['各自选路','统一建议','分散引导'];
function table(header,rows,selected=-1){return '<table><thead><tr>'+header.map(s=>'<th>'+s+'</th>').join('')+'</tr></thead><tbody>'+rows.map((r,i)=>'<tr class="'+(i===selected?'current':'')+'">'+r.map(s=>'<td>'+s+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
const put=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value};
export async function init(ctx){
 const {asset,state,moveTo,redraw,icons,project,opts}=ctx;
 const ensureVisible=()=>{if(!opts.passage)$('opt-passage')?.click()};
 const [routes,data,region]=await Promise.all(['corridors','flowdata','region'].map(async k=>JSON.parse(new TextDecoder().decode(await asset(k+'.json')))));
 const fleet=makeFleet(ctx,routes,region),brief=routes.map(({track,...r})=>r),{sensors,rows}=data;
 const cfg={rate:90,mine:-1,policy:1,limit:-1,adoption:55,seed:42};
 const workerUrl=URL.createObjectURL(new Blob([$('solver').textContent],{type:'text/javascript'}));const worker=new Worker(workerUrl);URL.revokeObjectURL(workerUrl);
 let mode=0,playing=!matchMedia('(prefers-reduced-motion: reduce)').matches,rate=8,live=null,tick=354,previous=0,serial=0,complete=0,timer,row=rows.find(r=>r[0]==='09:23'),hero=null,items,curve,cross,peak=0,view='home';
 const title=i=>routes[i].name,select=(key,n)=>all('[data-'+key+']').forEach(b=>b.setAttribute('aria-pressed',+b.dataset[key]===n));
 function updateClock(){put('elapsed','+'+minsec(tick));$('scrub').value=tick;$('scrub').style.setProperty('--pct',100*tick/(live?.duration||1)+'%')}
 function play(on){playing=on;previous=0;$('play').innerHTML=icons[on?'Pause':'Play'];$('play').setAttribute('aria-label',on?'暂停':'播放');redraw()}
 function setMode(n){mode=n;select('mode',mode);$('labels').classList.toggle('quiet',mode>0);redraw()}
 function detach(){view='free';if(mode===1){setMode(0);if(live&&tick>=live.to)updateResult()}}
 function overview(start=false){ctx.stop();ctx.select(null);ctx.closePanels();const w=innerWidth,h=innerHeight;
  const dest={x:w<680?1050:125,n:w<680?1390:1400,y:40,az:172,el:43,h:w<680?5200:Math.max(3400,6030*h/w)};
  if(start)Object.assign(state,dest);else moveTo(dest);view='home';setMode(0);
 }
 function focusRoute(i,inside=false){ctx.tunnel=i;ensureVisible();const r=routes[i];ctx.select(null);ctx.stop();ctx.closePanels();
  const p=place(r,inside?(r.enter+r.exit)/2:r.enter-115);
  moveTo({x:p.x,n:p.n,y:p.y,az:inside?124:155,el:inside?45:52,h:inside?260:305});setMode(inside?2:0);view='road';
 }
 function follow(){if(!live)return;ensureVisible();ctx.stop();ctx.select(null);ctx.closePanels();setMode(1);view='car';
  if(tick<=live.from+1||tick>=live.to-1)tick=live.from+2;
  redraw();
 }
 function heat(){ensureVisible();ctx.stop();ctx.closePanels();moveTo({x:1800,n:innerWidth<680?3150:1800,y:0,az:0,el:innerWidth<680?76:61,h:Math.max(9700,11200*innerHeight/innerWidth)});setMode(3);view='heat'}
 function peakView(){if(!live)return;const r=live.routes[peak];if(r.peak>0){tick=r.at;play(false)}focusRoute(peak)}
 const badges=routes.map((r,i)=>{
  const b=document.createElement('button');b.className='routeMark';b.title='查看'+r.name+'入口';b.innerHTML='<i></i>'+r.name+'<span></span>';b.firstChild.style.background=palette[i];b.onclick=()=>focusRoute(i);$('markers').append(b);return b;
 });
 const mine=document.createElement('button');mine.className='routeMark hero';mine.onclick=follow;mine.textContent='我的车';$('markers').append(mine);
 const chart=()=>{
  put('graphTitle',(cfg.policy===2?'分散引导':'统一建议')+' · 人均行程');
  if(!curve){$('graph').innerHTML='';put('threshold','正在计算 0% 至 100% 的采纳率…');return}
  const lo=Math.min(...curve),hi=Math.max(...curve),x=i=>30+i*2.78,y=v=>76-65*(v-lo)/Math.max(.01,hi-lo);
  const text=(a,b,s)=>'<text x="'+a+'" y="'+b+'" font-size="10" fill="#58766c">'+s+'</text>';
  const path=curve.map((v,i)=>x(i)+','+y(v)).join(' '),a=cfg.policy?cfg.adoption:0;
  $('graph').innerHTML='<path d="M30 '+y(curve[0])+'H308" stroke="#bd7958" stroke-dasharray="3 3"/><polygon points="30,80 '+path+' 308,80" fill="#10746613"/><polyline points="'+path+'" stroke="#095f54" stroke-width="2" fill="none"/><circle cx="'+x(a)+'" cy="'+y(curve[a])+'" r="4" fill="#d65421"/>'+text(0,13,fmt(hi))+text(0,80,fmt(lo))+text(28,98,'0%')+text(154,98,'50%')+text(284,98,'100%');
  put('threshold',cross==null?'本次未出现先改善、后劣于基线的反转。':'采纳率达到 '+cross+'% 时，人均行程在改善后首次超过各自选路。');
 };
 function updateResult(){
  const r=live.routes;peak=r.reduce((k,v,i)=>v.peak>r[k].peak?i:k,0);
  put('personal',fmt(live.mine));put('average',fmt(live.mean));put('peak',String(r[peak].peak));put('peakRoad',r[peak].peak?title(peak)+' · 最长排队':'最长排队');put('via',title(live.via));
  put('sceneName',data.date+'　'+row[0]+' HKT　·　'+live.total.toLocaleString('en-US')+' 辆车　·　模型推算');
  $('comparison').innerHTML=table(['策略','我的车 / 分','人均 / 分','延误 / 车时'],items.map((z,i)=>[names[i],fmt(z.mine),fmt(z.mean),fmt(z.delay/60)]),cfg.policy);
  $('pathDetails').innerHTML=table(['经由','出发车辆','人均 / 分','峰值 / 米'],r.map((v,i)=>['<button data-go="'+i+'">'+title(i)+' ↗</button>',v.count,fmt(v.avg),v.peak]));
  all('[data-go]').forEach(b=>b.onclick=()=>focusRoute(+b.dataset.go));
  const p=r[peak];put('cause',live.changed+' 辆车改变了原有选择。'+(p.peak?title(peak)+' 在 +'+minsec(p.first)+' 开始出现排队，'+(p.spill>=0?'队尾于 +'+minsec(p.spill)+' 回溢到'+sensors[peak].name.split(' - ')[0]+'，':'队尾未到达上游检测点，')+'在 +'+minsec(p.at)+' 达到 '+p.peak+' 米。':'三条路线均未检测到入口排队。'));
  const waiting=r.reduce((sum,v)=>sum+v.pending,0);
  if(waiting) $('cause').append(' 路线上游饱和时，另有车辆在起点等待。各线起点等待峰值按红、西、东隧顺序为 '+r.map(v=>v.pending).join('、')+' 辆。');
  $('evidence').innerHTML='<p>香港运输署 · '+data.date+' '+row[0]+' HKT</p>'+table(['路线','K03 分钟','接驳推算','容量 辆/分'],r.map((v,i)=>[title(i),row[1][i],fmt(v.post),fmt(v.cap)]))+sensors.map((s,i)=>'<p>'+s.name+' · '+s.id+'<br>'+(row[2][i]?row[2][i][0]+' km/h　'+row[2][i][1]+' 辆 / 5 分　占用率 '+row[2][i][2]+'%':'缺少完整窗口')+'</p>').join('');
  const diff=live.mean-items[0].mean;
  $('readout').innerHTML=(cfg.policy===1?'统一推荐'+title(live.target):names[cfg.policy])+'　·　'+(Math.abs(diff)<.05?'与基线持平':(diff>0?'<strong>人均多用 '+fmt(diff)+' 分钟</strong>':'人均节省 '+fmt(-diff)+' 分钟'))+'　·　模型推算';
  if(mode===1&&(tick>=live.to||tick<=live.from))tick=live.from+2;
  $('scrub').max=live.duration;put('until',minsec(live.duration));tick=Math.min(tick,live.duration);chart();redraw();
 }
 function request(delay=0){
  clearTimeout(timer);select('policy',cfg.policy);const id=++serial;curve=null;cross=null;
  const a=cfg.policy?cfg.adoption:0;$('adoption').disabled=!cfg.policy;$('adoption').value=a;$('adoption').style.setProperty('--pct',a+'%');put('percent',a+'%');
  put('readout','正在重算相同出发车辆的行程…');$('saveData').disabled=true;$('resultsPanel').classList.add('pending');
  timer=setTimeout(()=>worker.postMessage({id,cfg,routes:brief,row,sensors}),delay);
 }
 worker.onerror=e=>put('readout','推演加载失败，请重新打开完整文件。');
 worker.onmessage=({data:v})=>{if(v.id!==serial)return;if(v.error){put('readout',v.error);return}
  if(v.live){live=v.live;items=v.items;complete=v.id;previous=0;$('resultsPanel').classList.remove('pending');updateResult();$('saveData').disabled=false}
  else{curve=v.curve;cross=v.cross;chart()}
 };
 function save(){const file=new Blob([JSON.stringify({version:2,date:data.date,clock:'HKT',snapshot:row,sensors,source:data.source,sha256:data.hashes,k03:data.K03,settings:{...cfg,adoption:cfg.policy?cfg.adoption:0},strategies:names,comparison:items,scanPolicy:cfg.policy||1,scanComplete:!!curve,curveMinutes:curve,crossPercent:cross,method:$('resultsPanel').querySelector('details').textContent},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download='维港推演-'+row[0].replace(':','')+'-'+(cfg.policy?cfg.adoption:0)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)}
 $('saveData').onclick=save;
 $('history').max=rows.at(-1)[0];$('history').onchange=e=>{const chosen=rows.find(v=>v[0]===e.target.value);if(!chosen){e.target.value=row[0];put('readout','这个时刻缺少快照，已保留 '+row[0]);return}row=chosen;request()};
 $('adoption').oninput=e=>{cfg.adoption=+e.target.value;request(55)};
 all('[data-policy]').forEach(b=>b.onclick=()=>{cfg.policy=+b.dataset.policy;request()});
 for(const [id,k] of [['demand','rate'],['myRoute','mine'],['restriction','limit']])$(id).onchange=e=>{cfg[k]=+e.target.value;request()};
 $('openLab').onclick=$('params').onclick=()=>{ctx.closePanels();ctx.select(null);$('resultsPanel').hidden=false;$('resultsPanel').scrollTop=0};$('closeLab').onclick=ctx.closePanels;
 $('expand').onclick=()=>{const folded=$('dock').classList.toggle('fold');$('expand').setAttribute('aria-label',folded?'展开控制台':'折叠控制台');redraw()};
 $('play').onclick=()=>{if(live&&mode===1&&tick>=live.to)tick=live.from+2;else if(live&&tick>=live.duration)tick=0;play(!playing)};$('restart').onclick=()=>{tick=0;play(true)};
 $('scrub').oninput=e=>{tick=+e.target.value;play(false)};$('tempo').onclick=()=>{rate=({1:4,4:8,8:20,20:60,60:1})[rate];put('tempo',rate+'×')};
 $('mine').onclick=follow;$('queue').onclick=peakView;
 all('[data-mode]').forEach((b,i)=>b.onclick=()=>{if(!i)overview();if(i===1)follow();if(i===2)focusRoute(mode===2?(+ctx.tunnel+1)%3:live?.via??0,true);if(i===3)heat()});
 window.addEventListener('keydown',e=>{if(e.key==='Escape')$('resultsPanel').hidden=true});
 window.addEventListener('resize',()=>{if(view==='home')overview(true);else if(view==='heat')heat()});
 document.addEventListener('visibilitychange',()=>{previous=0;redraw()});
 function before(now,moving){
  if(playing&&live&&complete===serial&&!document.hidden){if(previous)tick+=Math.min(.25,(now-previous)/1000)*rate/5;
   if(mode===1&&tick>=live.to){tick=live.to;play(false);put('readout','我的车已抵达港湾道，点击全景继续观察车流。')}else if(tick>=live.duration){tick=live.duration;play(false)}else redraw();previous=now}
  if(!live){fleet.update(null,0,mode);return}
  const tracking=mode===1&&!moving;
  if(tracking){
   const f=live.frames[live.via],j=f.ids.indexOf(live.me),s=Math.floor(tick);
   const a=positionAt(f,j,s),b=positionAt(f,j,Math.min(s+1,live.duration));
   const {x,n,y}=place(routes[live.via],a+(b-a)*(tick-s));
   Object.assign(state,{x,n,y,az:174,el:55,h:innerWidth<650?198:154});
  }
  hero=fleet.update(live,tick,mode);if(!hero)hero=place(routes[live.via],tick<live.to?0:routes[live.via].length);
  if(tracking)Object.assign(state,{x:hero.x,n:hero.n,y:hero.y});
  updateClock();
 }
 function paint(){
  if(!live)return;const bounds=[],bottom=$('dock').getBoundingClientRect().top-15;
  function pin(b,a,priority=false){const [x,y0]=project(a.x,a.n,a.y+3),y=y0-48;
   b.hidden=!opts.passage||x<52||x>innerWidth-55||x>innerWidth-139&&Math.abs(y-innerHeight*.45)<144||y<106||y>bottom-36||!priority&&bounds.some(([u,v])=>Math.abs(x-u)<111&&Math.abs(y-v)<49);
   if(!b.hidden){b.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) translateX(-50%)';bounds.push([x,y])}}
  if(hero&&tick>live.from&&tick<live.to&&opts.passage&&!(mode===3&&innerWidth<680)){
   const trail=live.frames[live.via],j=trail.ids.indexOf(live.me),f=Math.floor(tick);
   const waiting=j>=trail.c[f*trail.cells.length];
   const label=waiting?'等待进场':hero.y< -3?'我的车 · 隧道内':'我的车';if(mine.textContent!==label)mine.textContent=label;
   pin(mine,hero,true);
  }else mine.hidden=true;
  badges.forEach((b,i)=>{const r=routes[i],q=Math.round(live.frames[i].q[Math.floor(tick)]),m=live.routes[i];
   const info=q>45?'排队 '+q+' m':m.count?fmt(m.avg)+' 分':'无车';if(b.lastChild.textContent!==info)b.lastChild.textContent=info;b.classList.toggle('hot',q>45);
   if(mode===1||!opts.passage)b.hidden=true;else if(mode===2&&view==='road'&&ctx.tunnel===i){b.hidden=false;b.style.transform='translate3d('+innerWidth*.5+'px,120px,0) translateX(-50%)';b.lastChild.textContent='南行 · 剖面示意';b.classList.remove('hot')}else{
    const at=place(r,r.enter+(r.exit-r.enter)*.44);
    if(mode===3&&innerWidth<680){const [x,y]=project(at.x,at.n,at.y);b.hidden=x<0||x>innerWidth||y>bottom||y<120;
     b.style.transform='translate3d('+Math.max(62,Math.min(innerWidth-62,x))+'px,'+(y-(i===0?48:42))+'px,0) translateX(-50%)';
    }else pin(b,at);
   }
  });
 }
 if(location.hash==='#check')window.flowTest={get state(){return {live,mode,playing,tick,complete,serial,hero,cross,curve,vehicles:fleet.body.count}},cfg,play,focusRoute,request,routes};
 play(playing);request();return {before,paint,overview,detach,render:fleet.render};
}
