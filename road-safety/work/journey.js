// Hong Kong route comparisons. These records are independent of the trajectory classifier.
const Journey=(()=>{
  const api=location.hostname==='127.0.0.1'?'/api/route':'https://tdas-api.hkemobility.gov.hk/tdas/api/route';
  const addressAPI='https://www.als.gov.hk/lookup';
  const tunnels={cht:'红磡海底隧道',wht:'西区海底隧道',eht:'东区海底隧道'};
  const defaults=[{name:'红磡站 · 畅运道 8 号',lat:22.30247,long:114.1816},{name:'中环街市 · 德辅道中 80 号',lat:22.28429,long:114.15578}];
  const period=300000, offsets=[0,15,30];
  let points=defaults.slice(), stuck=false, priority=0, wait=15, budget=30, currentRoad='', chosen='';
  let viaOK=false, turnDelay=3, batch=null, running=null, problem='', lastTry=0, searchJob=null, camJob=null;
  let cameraSide=0, camList=[], cameraIndex=0, photoURL='', replayTimer=null;
  const hkt=(t,full=false)=>new Date(t+8*36e5).toISOString().replace('T',' ').slice(full?0:11,full?19:16);
  const when=(t,m)=>((hkt(t,true).slice(0,10)!==hkt(t+m*60000,true).slice(0,10))?'次日 ':'')+hkt(t+m*60000);
  const coord=p=>({lat:p.lat,long:p.long});
  const same=(p,q)=>p&&q&&p.lat===q.lat&&p.long===q.long;
  const example=()=>same(points[0],defaults[0])&&same(points[1],defaults[1]);
  const fresh=()=>batch&&!batch.offline&&!problem&&Date.now()-batch.at>=-60000&&Date.now()-batch.at<period;
  const km=v=>Number(v.toFixed(2))+' km';
  function minutes(value){
    const m=/^(\d{1,3}):([0-5]\d)$/.exec(value);
    if(!m)throw Error('时间格式异常');
    return +m[1]*60 + +m[2];
  }
  function decode(j,kind='ST'){
    if(!j||!Number.isFinite(j.distM)||j.distM<=0||!Array.isArray(j.route)||!j.route.length)throw Error('无可用路线');
    const road=Object.keys(tunnels).find(k=>j[k]===true)||'';
    const main={advisory:Array.isArray(j.note)?j.note.filter(v=>typeof v==='string').join(' '):'',code:road||kind,name:tunnels[road]||(kind==='SD'?'最短距离路线':'最短时间路线'),mins:minutes(j.eta),km:j.distM/1000,kind};
    const list=[main];
    if(kind==='ST'&&Array.isArray(j.ar))for(const x of j.ar){
      if(!x||!Object.hasOwn(tunnels,x.name)||list.some(v=>v.code===x.name))continue;
      const distance=/^([\d.]+)\s*(公里|km|米|m)$/.exec(x.distU);
      if(!distance||!(+distance[1]>0))continue;
      try{list.push({code:x.name,name:tunnels[x.name],mins:minutes(x.eta),km:+distance[1]/(['m','米'].includes(distance[2])?1000:1),kind:'ALT'})}catch{}
    }
    return list;
  }
  async function query(a,b,delay,type,job){
    const response=await fetch(api,{method:'POST',cache:'no-store',credentials:'omit',signal:AbortSignal.any([job.signal,AbortSignal.timeout(27000)]),headers:{'Content-Type':'application/json'},body:JSON.stringify({start:coord(a),end:coord(b),departIn:delay,lang:'sc',type})});
    if(!response.ok)throw Error('路线不可用');
    return decode(await response.json(),type);
  }
  // No turn restriction data. A via-point only models two independent trips.
  async function via(a,b,v,extra,job){
    const [leg1]=await query(a,v,0,'ST',job);
    const after=leg1.mins+extra;
    if(after>90)throw Error('超出预测范围');
    const slot=Math.round(after/15)*15;
    const [leg2]=await query(v,b,slot,'ST',job);
    return {name:'经确认点折返',code:'via',kind:'VIA',mins:after+leg2.mins,km:leg1.km+leg2.km,leg1:leg1.mins,extra,slot,leg2:leg2.mins};
  }
  function fallback(){
    if(!example())return null;
    const data={};for(const [k,j] of Object.entries(routeSample.data))data[k]=decode(j,k==='SD'?'SD':'ST');
    return {at:routeSample.at,offline:true,data};
  }
  function invalidate(){extraDelay=10;running?.abort();running=null;batch=null;problem='';chosen='';currentRoad='';lastTry=0;stopReplay()}
  async function fetchRoutes(){
    if(view!==5||running)return;
    const [a,b,v]=points;
    if(same(a,b))return msg('请选两个不同的地点');
    const job=new AbortController(),at=Date.now();lastTry=at;running=job;stopReplay();
    if(!batch)batch=fallback();
    paint();
    const data={},tasks=offsets.map(n=>[n,query(a,b,n,'ST',job)]);
    tasks.push(['SD',query(a,b,0,'SD',job)]);
    if(stuck&&viaOK&&v)tasks.push(['via',via(a,b,v,turnDelay,job)]);
    await Promise.all(tasks.map(async ([key,p])=>{try{data[key]=await p}catch{}}));
    if(job!==running||view!==5)return;
    running=null;
    if(data[0]){if(batch?.offline){chosen='';currentRoad=''}batch={at,data,offline:false};problem=''}
    else problem=location.protocol==='file:'?'路线服务未连接，可从项目文件夹打开 Start-Mojian.cmd 重试。':'当前路线查询失败，请检查网络或换一个临近道路的地址。';
    paint();
  }
  function atDelay(delay){
    const routes=[...(batch?.data[delay]||[])];
    if(!delay&&batch?.data.SD){
      const d=batch.data.SD[0];
      const twin=routes.find(x=>Math.abs(x.km-d.km)<.011&&x.mins===d.mins&&(x.code===d.code||x.code==='ST'));
      if(twin)routes[routes.indexOf(twin)]={...twin,short:true};
      else routes.push({...d,short:true,code:'SD',baseRoad:d.code});
    }
    return routes;
  }
  function project(r,delay,action){
    const total=r.mins+delay;
    return {...r,delay,total,action,id:r.code+'-'+delay};
  }
  function compareOptions(){
    let now=atDelay(0),rows=[];
    if(!now.length)return rows;
    if(!now.some(x=>x.code===currentRoad&&x.kind!=='SD'))currentRoad=now[0].code;
    const focus=now.find(x=>x.code===currentRoad);
    if(stuck){
      rows.push(project(focus,0,'按原计划'));
      const later=batch.data[wait]?.find(x=>x.code===currentRoad);
      if(later)rows.push(project(later,wait,'等 '+wait+' 分钟'));
      for(const x of now)if(x.code!==currentRoad)rows.push(project(x,0,x.baseRoad===currentRoad?'同隧道短路程':'改走备选'));
      if(viaOK&&points[2]&&batch.data.via)rows.push(project(batch.data.via,0,'掉头推演'));
    }else{
      for(const n of offsets)for(const x of atDelay(n))rows.push(project(x,n,n?'晚 '+n+' 分钟':'现在出发'));
    }
    return rows;
  }
  function ordering(a,b){return (priority?a.mins-b.mins:0)||a.total-b.total||(a.kind==='SD')-(b.kind==='SD')||a.km-b.km}
  function normalise(x){
    const p=x.Address?.PremisesAddress;if(!p)return null;
    const c=p.ChiPremisesAddress||{},e=p.EngPremisesAddress||{},g=[p.GeospatialInformation].flat()[0];
    const lat=+g?.Latitude,long=+g?.Longitude;
    if(!(lat>22&&lat<22.7&&long>113.7&&long<114.55))return null;
    const road=[c.ChiStreet?.StreetName,c.ChiStreet?.BuildingNoFrom?c.ChiStreet.BuildingNoFrom+' 号':''].filter(Boolean).join(' ');
    const name=[c.ChiDistrict?.DcDistrict,road,c.ChiEstate?.EstateName,c.BuildingName].filter(Boolean).join(' · ')||[e.BuildingName,e.EngStreet?.StreetName].filter(Boolean).join(' · ');
    return name?{name,lat,long}:null;
  }
  let hits=[];
  function locate(index){
    searchJob?.abort();hits=[];
    modal('选择'+['起点','目的地','折返点'][index],`<p>查询香港地址。点击搜索后，关键词会发送给香港政府地址查询服务。请核对区名和街道，建议选用公共地标。</p><form id="addressForm" class="flex mt"><input id="addressKey" class="grow" required maxlength="85" aria-label="地点关键词" placeholder="例：紅磡站、Central Market"><button class="btn primary">搜索</button></form><div class="mt" id="hitList" aria-live="polite"></div>`);
    $('addressKey').focus();
    $('addressForm').onsubmit=async ev=>{
      ev.preventDefault();const q=$('addressKey').value.trim(),box=$('hitList');if(!q)return;
      searchJob?.abort();const job=searchJob=new AbortController();box.textContent='正在匹配地址…';hits=[];
      try{
        const r=await fetch(addressAPI+'?q='+encodeURIComponent(q)+'&n=10',{credentials:'omit',headers:{Accept:'application/json'},signal:AbortSignal.any([job.signal,AbortSignal.timeout(12000)])});
        if(!r.ok)throw Error();const j=await r.json();if(job!==searchJob||!box.isConnected)return;
        hits=(j.SuggestedAddress||[]).map(normalise).filter(Boolean).filter((p,i,all)=>i===all.findIndex(v=>same(p,v)));
        box.innerHTML=hits.map((p,n)=>`<button class="jHit" onclick="Journey.pick(${index},${n})">${ic('pin')}<span>${esc(p.name)}<small>${p.lat.toFixed(5)} · ${p.long.toFixed(5)}</small></span></button>`).join('')||'没有匹配结果，可试试繁体中文、英文或具体门牌。';
      }catch{if(job===searchJob)box.textContent='地址服务暂时不可用，请重试。'}
    };
  }
  function pick(index,n){
    const p=hits[n];if(!p)return;
    if(points.some((v,i)=>i!==index&&same(p,v)))return $('error').textContent='请选一个与已有地点不同的位置。';
    points[index]=p;viaOK=false;if(index!==2)points.length=2;
    $('modal').close();invalidate();open();
  }
  function swap(){points=[points[1],points[0]];viaOK=false;invalidate();open()}
  function reset(){points=defaults.slice();stuck=false;priority=0;wait=15;budget=30;viaOK=false;turnDelay=3;invalidate();open()}

  function clearPhoto(){camJob?.abort();camJob=null;if(photoURL)URL.revokeObjectURL(photoURL);photoURL=''}
  function camera(side){
    if(!$('jCams'))return;
    cameraSide=side;cameraIndex=0;
    const p=points[side];
    camList=cameras.map(([id,name,lat,lon])=>({id,name,d:Math.hypot((lat-p.lat)*111.2,(lon-p.long)*103)})).sort((a,b)=>a.d-b.d).slice(0,6);
    $('jCams').innerHTML=`<div class="row"><h2>道路快拍</h2>${tabs(['起点附近','终点附近'],side,i=>'Journey.camera('+i+')')}</div>
      <div class="jPhoto"><div id="jPhoto">加载中…</div><span id="jShot"></span></div>
      <div class="flex"><select aria-label="道路摄像点" class="grow" onchange="Journey.photo(this.selectedIndex)">${camList.map(c=>`<option>${esc(c.name)} · ${c.d.toFixed(2)} km</option>`).join('')}</select>${icon('back','更新快拍','Journey.photo()')}</div>
      <small class="mt8">运输署快拍 · 约每 2 分钟更新。按直线距离匹配，镜头未必覆盖所选路线。</small>`;
    photo();
  }
  let shotAt=0,shotTime=0;
  function shotLabel(){
    if(!$('jShot')||!photoURL)return;
    const age=Date.now()-shotTime;
    $('jShot').textContent=shotTime&&age>=-60000?(age>300000?'旧图 · ':'文件更新 · ')+hkt(shotTime,true).slice(5)+' HKT':'拍摄时间未知';
  }
  async function photo(i=cameraIndex){
    if(!$('jPhoto'))return;
    clearPhoto();cameraIndex=i;shotAt=Date.now();$('jShot').textContent='';$('jPhoto').textContent='正在获取道路快拍…';
    const job=camJob=new AbortController(),cam=camList[i];
    try{
      const r=await fetch('https://tdcctv.data.one.gov.hk/'+cam.id+'.JPG',{cache:'no-store',credentials:'omit',signal:AbortSignal.any([job.signal,AbortSignal.timeout(12500)])});
      if(!r.ok)throw Error();const blob=await r.blob();if(job!==camJob)return;
      const img=new Image();img.alt=cam.name;img.src=photoURL=URL.createObjectURL(blob);await img.decode();if(job!==camJob)return;
      shotTime=Date.parse(r.headers.get('last-modified')||'');$('jPhoto').replaceChildren(img);shotLabel();
    }catch{if(job===camJob){clearPhoto();$('jPhoto').innerHTML='暂时取不到快拍，试试其他镜头。'}}
  }
  function open(){
    const place=i=>`<button class="jPlace" onclick="Journey.locate(${i})"><span class="jPin p${i}">${i?'终':'起'}</span><span class="grow"><small>${i?'目的地':stuck?'当前位置':'出发地'}</small><b>${esc(points[i].name)}</b></span>${ic('search')}</button>`;
    $('section').innerHTML=`<div class="jTrip"><div class="jSide"><div class="panel jPad"><div class="jModes">${tabs(['出发前规划','堵车了怎么办'],+stuck,i=>'Journey.mode('+i+')')}</div>
        <div class="jPlaces">${place(0)}${place(1)}${icon('compare','互换起终点','Journey.swap()')}</div>
        <div id="jPrefs"></div><small class="jPrivacy">地点坐标将发往香港运输署查询。仅供出发前或安全停车后参考。</small></div>
        <div id="jCams" class="panel jPad"></div></div><div id="jMain"></div></div>`;
    camera(cameraSide);if(!fresh()&&!running&&(!lastTry||Date.now()-lastTry>30000))fetchRoutes();else paint();
  }
  function mode(i){stuck=!!i;chosen='';priority=0;viaOK=false;stopReplay();open()}
  function prefs(){
    const opts=atDelay(0).filter(x=>x.kind!=='SD');
    $('jPrefs').innerHTML=`${stuck?`<label class="jLabel">原计划路线<select aria-label="原计划路线" onchange="Journey.set('road',this.value)">${opts.map(x=>`<option value="${x.code}" ${x.code===currentRoad?'selected':''}>${x.name}</option>`).join('')}</select></label>
      <label class="jLabel">原地等待<select aria-label="等待时长" onchange="Journey.set('wait',+this.value)">${[15,30].map(n=>`<option value="${n}" ${wait===n?'selected':''}>${n} 分钟</option>`).join('')}</select></label>
      <details class="jTurn" ${points[2]?'open':''}><summary>模拟合法掉头</summary><p class="note">仅估算经指定点折返的时间，无法核实转向限制。</p>
      <button class="link" onclick="Journey.locate(2)">${esc(points[2]?.name||'选择折返点')} ${ic('pin',15)}</button>
      ${points[2]?`<label class="jLabel">额外耗时<select aria-label="折返额外耗时" onchange="Journey.set('extra',+this.value)">${[0,3,5,10].map(n=>`<option value="${n}" ${n===turnDelay?'selected':''}>${n} 分钟</option>`).join('')}</select></label><label><input type="checkbox" onchange="Journey.set('confirm',this.checked)" ${viaOK?'checked':''}> 我已核实此处允许且适合掉头</label>`:''}</details>`:
      `<div class="jLabel">优先考虑${tabs(['更早到达','少开一会'],priority,i=>"Journey.set('priority',"+i+")")}</div>`}
      <label class="jLabel">希望多久内到<select aria-label="行程预算" onchange="Journey.set('budget',+this.value)">${[15,20,25,30,45,60,90,120].map(n=>`<option value="${n}" ${budget===n?'selected':''}>${n} 分钟</option>`).join('')}</select></label>`;
  }
  function set(k,v){
    stopReplay();chosen='';
    if(k==='priority')priority=v;if(k==='budget')budget=v;if(k==='wait')wait=v;if(k==='road')currentRoad=v;
    if(k==='extra')turnDelay=v;if(k==='confirm')viaOK=v;
    if(['extra','confirm'].includes(k)){
      if(batch)delete batch.data.via;
      if(viaOK){running?.abort();running=null;return fetchRoutes()}
    }
    paint();
  }
  function stopReplay(){clearInterval(replayTimer);replayTimer=null;}
  function replay(){
    const cars=[...document.querySelectorAll('.jRace')];if(!cars.length)return;
    if(replayTimer){stopReplay();paint();return}
    const start=performance.now(),end=Math.max(...cars.map(c=>+c.dataset.total),1);
    $('jPlay').innerHTML=ic('pause',15)+' 结束模拟';
    replayTimer=setInterval(()=>{
      const t=Math.min(end,(performance.now()-start)*end/7800);
      cars.forEach(el=>{
        const {delay,total}=el.dataset;
        const p=Math.max(0,Math.min(1,(t-delay)/Math.max(.01,total-delay)));
        el.querySelector('i').style.left=p*100+'%';
        el.querySelector('em').textContent=t>=+total?'已到达':t<+delay?'等待中':'行驶中';
      });
      $('jSimTime').textContent='已过 '+Math.floor(t)+' 分钟';
      if(t>=end){stopReplay();$('jPlay').innerHTML=ic('play',14)+' 再模拟一次'}
    },65);
  }
  function select(id){stopReplay();chosen=id;paint()}
  function timeRisk(row){const gap=budget-row.total;return gap<0?'预计超时 '+(-gap)+' 分钟':gap===0?'刚好到点':'剩余 '+gap+' 分钟'}
  // Preserve the original TDAS result. Stress only the selected departure and option.
  let extraDelay=10;
  function whatIf(rows,active){
    if(active.kind==='VIA')return null;
    const rivals=rows.filter(r=>r.kind!=='VIA'&&r.id!==active.id).sort((a,b)=>a.total-b.total||a.km-b.km);
    if(!rivals.length)return null;
    const next=rivals[0],projected=active.total+extraDelay;
    return {delay:extraDelay,projected,threshold:next.total-active.total,next:next.id,
      difference:projected-next.total,margin:budget-projected};
  }
  function scenarioView(rows,active){
    const sim=whatIf(rows,active);
    if(!sim)return '';
    const rival=rows.find(r=>r.id===sim.next),name=r=>r.action+' · '+r.name;
    const {threshold,difference,projected,margin}=sim;
    const width=Math.max(projected,rival.total,budget,1);
    const bar=(r,t,extra)=>`<div class="jBar"><span>${esc(name(r))}</span><div><i style="width:${(t-extra)/width*100}%"></i><em style="width:${extra/width*100}%"></em><b style="left:${budget/width*100}%"></b></div><strong>${t} 分</strong></div>`;
    return `<div class="row wrap"><strong>${difference===0?'两种方案同时到达':difference>0?'备选快 '+difference+' 分钟':'所选快 '+(-difference)+' 分钟'}</strong>${badge(margin<0?'所选超时 '+(-margin)+' 分钟':'所选余量 '+margin+' 分钟',margin<0?'o':'g')}</div>
      ${bar(active,projected,extraDelay)}${bar(rival,rival.total,0)}
      <p>${threshold>0?'所选方案多用 '+threshold+' 分钟，两者就一样快。':threshold===0?'两者原本同样快。':'即使不加延误，备选也快 '+(-threshold)+' 分钟。'}虚线为 ${budget} 分钟预算。</p>`;
  }
  function simulate(v){
    extraDelay=clamp(Math.round(+v),0,45);
    $('jAdded').textContent='+'+extraDelay+' 分钟';
    const rows=compareOptions(),active=rows.find(x=>x.id===chosen);
    if(active)$('jVersus').innerHTML=scenarioView(rows,active);
  }
  function stressPanel(rows,active){
    if(active.kind==='VIA')return '<small>折返按两段路线单独估算，不参与自动选择。</small>';
    if(!whatIf(rows,active))return '<small>缺少其他方案，暂时无法模拟改选。</small>';
    return `<div class="jStress"><div class="row wrap"><h3>如果所选方案再堵一会？</h3>${badge('手动假设','o')}</div>
      <label class="row">额外延误<input id="jDelay" aria-label="假设额外延误" type="range" min="0" max="45" step="1" value="${extraDelay}" oninput="Journey.simulate(this.value)"><strong id="jAdded">+${extraDelay} 分钟</strong></label>
      <div id="jVersus" aria-live="polite">${scenarioView(rows,active)}</div>
      <small>橙色为假设延误。对比其余方案中总耗时最短的一项，假定它不受影响。路线可能重叠，不能据此判断堵车何时结束。</small></div>`;
  }
  function historyInfo(active){
    if(active.kind==='VIA'||batch?.offline)return '';
    const seen=new Set(),values=[];
    for(const e of db.tripReports){
      if(!e.review||e.source!=='联网查询'||!e.elapsed||+e.elapsed<=0||!Number.isFinite(+e.elapsed)||e.result==='取消行程'||e.result==='还未出发')continue;
      if(e.places[0]!==points[0].name||e.places[1]!==points[1].name||seen.has(e.queryTime))continue;
      const trip=e.rows.find(x=>x.id===e.chosen);
      if(!trip||trip.code!==active.code||trip.delay!==active.delay||trip.kind!==active.kind||trip.name!==active.name)continue;
      seen.add(e.queryTime);values.push(+e.elapsed-trip.total);
    }
    if(values.length<5)return `<small class="jHistory">同起终点和方案已有 ${values.length} 次联网行程经核对。积累 5 次后显示历史偏差范围。</small>`;
    const min=Math.min(...values),max=Math.max(...values),signed=x=>x>0?'+'+x:String(x);
    return `<div class="jHistory"><b>${values.length} 次复核行程的实际用时偏差为 ${signed(min)} 至 ${signed(max)} 分钟</b><small>若重现过去的偏差，总用时约 ${Math.max(active.delay,active.total+min)}–${Math.max(active.delay,active.total+max)} 分钟。相同方案的具体道路可能变化，历史范围不代表到达概率。</small></div>`;
  }
  function paint(){
    if(!$('jMain'))return;stopReplay();
    const rows=compareOptions(),online=fresh()&&!running;
    prefs();
    const stamp=batch?hkt(batch.at,true):'';
    let status=running?'正在查询':online?'联网查询':batch?.offline?'示例快照':batch?'上次结果':'查询失败';
    const heading=`<div class="row wrap jStatus"><div class="flex">${badge(status,online?'g':'o',true)}<small>${stamp} ${batch?'香港时间':''}</small></div><button class="more" onclick="Journey.explain()">数据与算法 ${ic('help',14)}</button></div>`;
    let note=[];
    if(problem)note.push(problem);
    if(!online&&batch)note.push(batch.offline?'下方展示红磡站至中环街市的历史查询，仅供演示。':'下方为上次查询，请刷新后再判断。');
    if(!running&&batch){
      const missing=offsets.slice(1).filter(n=>!batch.data[n]);if(missing.length)note.push('暂缺晚 '+missing.join(' / ')+' 分钟的预测。');
      const advisory=batch.data[0]?.[0]?.advisory;if(advisory)note.push(esc(advisory));
      if(!batch.data.SD)note.push('最短距离查询暂不可用。');
      if(stuck&&viaOK&&!batch.data.via)note.push('未取得完整折返路线。');
    }
    const warn=note.length?`<div class="strip warn mb">${note.join(' ')}</div>`:'';
    if(!rows.length){$('jMain').innerHTML=`<div class="panel jPad">${heading}${warn}<div class="jEmpty">${running?'正在查询当前路线与未来路况…':'没有这组起终点的可用记录。'}${btn('重新查询','Journey.fetchRoutes()','back','',!!running)}</div></div>`;return}
    const ranked=rows.filter(x=>x.kind!=='VIA').sort(ordering),best=ranked[0],ref=rows[0];
    const pickRow=rows.find(x=>x.id===chosen)||best;chosen=pickRow.id;
    const focus=stuck?rows:rows.filter(x=>x.delay===pickRow.delay);
    const waiting=rows.find(x=>x.delay===wait);
    const delta=(a,b)=>a===b?'同时到达':a>b?'晚到 '+(a-b)+' 分钟':'早到 '+(b-a)+' 分钟';
    const alternative=ranked.find(x=>!x.delay&&x.code!==ref.code&&x.baseRoad!==ref.code);const threshold=alternative?alternative.total-ref.total:null;const margin=threshold===null?'':threshold>0?'原计划若再多耽误 '+threshold+' 分钟，就和最快备选一样久。':threshold===0?'最快备选与原计划同样快。':'最快备选比原计划少用 '+(-threshold)+' 分钟。';const msg1=stuck?(waiting?'原地等 '+wait+' 分钟再出发，预计比现在走'+delta(waiting.total,ref.total)+'。':'缺少原计划路线的延后预测。')+margin:
      (best.delay?'晚 '+best.delay+' 分钟出发，预计比当前时间优先路线'+delta(best.total,ref.total)+'。':'以下比较已计入出发前等待时间。');
    const summary=online?`<b>${priority?'行车用时最短':'预计最早到达'} · ${best.action}，${best.name}</b>`:'<b>历史查询演示 · 仅供回放</b>';
    const active=pickRow;
    const later=offsets.map(n=>batch.data[n]?.find(r=>r.code===active.code)?.mins).filter(Number.isFinite);
    const lo=Math.min(...later),hi=Math.max(...later);
    const windowText=later.length>1?`${later.length} 个时段的行车用时${hi===lo?'均为 '+hi:'为 '+lo+'–'+hi} 分钟。${hi>active.mins&&active.delay+hi>budget?'较慢的情形会超时。':''}`:'仅有单次估算，无法比较跨时段波动。';
    const tiles=stuck?'':`<div class="jTimes">${offsets.map(n=>{
      const x=rows.filter(r=>r.delay===n).sort(ordering)[0];return x?`<button class="${active.delay===n?'on':''}" onclick="Journey.select('${x.id}')"><small>${n?'晚 '+n+' 分钟':'现在出发'}</small><strong>${when(batch.at,x.total)} <span>到达</span></strong><small>开车 ${x.mins} 分钟</small></button>`:`<button disabled>+${n} 分钟<br>暂无结果</button>`;
    }).join('')}</div>`;
    const list=focus.map(r=>`<button class="jOption ${r===active?'on':''}" aria-pressed="${r===active}" onclick="Journey.select('${r.id}')">
      <div><strong>${r.name}</strong><small>${stuck?r.action+' · ':''}${r.short?'最短里程 · ':''}${km(r.km)}</small></div>
      <div class="jRace" data-total="${r.total}" data-delay="${r.delay}"><em>${r.delay?'等 '+r.delay+' 分钟 + ':''}开车 ${r.mins} 分钟</em><div><i>${ic('car',18)}</i></div></div>
      <div class="right"><strong>${when(batch.at,r.total)}</strong><small>${r.total} 分钟后到</small></div></button>`).join('');
    $('jMain').innerHTML=`<div class="panel jPad">${heading}${warn}
    <div class="jLead"><div class="jSky"></div><div class="jLeadText">${summary}<h2>${when(batch.at,best.total)} <span>到达 · 共 ${best.total} 分钟</span></h2><p>${msg1}</p></div></div>
    ${tiles}<div class="row jListHead"><h2>${stuck?'继续等待还是换路':'选择路线'}</h2><div class="flex"><small id="jSimTime"></small><button id="jPlay" class="more" onclick="Journey.replay()">${ic('play',14)} 模拟行程</button></div></div>
    <div class="jList">${list}</div>
    <div class="jBottom"><div class="row wrap"><h3>所选 · ${active.name}</h3>${badge(timeRisk(active),active.total>budget?'r':active.total+5>budget?'o':'g')}</div>
    <p>${active.kind==='VIA'?`首段 ${active.leg1} 分钟 + 额外 ${active.extra} 分钟 + 后段 ${active.leg2} 分钟。后段近似使用第 ${active.slot} 分钟出发的预测，不参与最快排序。`:windowText} ${active!==best?'与上方方案相比，预计'+delta(active.total,best.total)+'。':''}</p>
    <div class="row wrap"><small>仅比较延误风险，无法推算碰撞概率。</small>${btn('记录选择与反馈','Journey.report()','file','primary slim',!!running)}</div></div>
    ${historyInfo(active)}${stressPanel(rows,active)}
    <small class="jFoot">${stuck?'等待按同一位置稍后出发计算，无法预测队列何时消散。':'点选出发时段可比较该时段的备选路线。'} 模拟按平均进度播放。</small></div>`;
  }

  function report(){
    const rows=compareOptions(),active=rows.find(x=>x.id===chosen);if(!active||running)return;
    const entry={id:'TR'+Date.now().toString(36).toUpperCase(),created:new Date().toISOString(),places:points.slice(0,stuck&&viaOK?3:2).map(p=>p.name),queryTime:hkt(batch.at,true),source:fresh()?'联网查询':batch.offline?'示例快照':'历史结果',stuck,budget,rows,simulation:whatIf(rows,active),chosen:active.id,review:null};
    modal('记录行程反馈',`<div class="summary">${esc(entry.places.slice(0,2).join(' → '))}<p>${active.action} · ${active.name} · 预计共 ${active.total} 分钟</p></div>
      <form id="jReport" class="stack mt"><label class="field">后续情况<select name="result">${options(['还未出发','按预计到达','比预计更慢','比预计更快','有封路或施工','取消行程'])}</select></label>
      <label class="field">实际总耗时（可选，分钟）<input name="elapsed" type="number" min="1" max="1440"></label>
      <label class="field">备注<textarea rows="2" name="feedback" maxlength="300" placeholder="例如，入口有施工"></textarea></label>
      <p>起终点名称、路线比较与反馈保存在本浏览器的案例库中。请勿记录私人信息。</p><button class="btn primary">保存到案例库</button></form>`);
    $('jReport').onsubmit=ev=>{
      ev.preventDefault();Object.assign(entry,Object.fromEntries(new FormData(ev.target)));
      if(entry.elapsed!==''&&+entry.elapsed>0&&entry.result==='还未出发')entry.result=+entry.elapsed===active.total?'按预计到达':+entry.elapsed<active.total?'比预计更快':'比预计更慢';
      if(save('行程记录',entry.id,n=>n.tripReports.unshift(entry))){$('modal').close();go(2);msg('已保存到行程反馈，等待人工核对。')}
    };
  }
  function panel(){
    const list=db.tripReports;if(!list.length)return '';
    return `<div class="panel mt"><div class="row listhead wrap"><h2>行程反馈 · ${list.length}</h2><small>与预警训练集分开存放</small></div><div class="scroll">${table('出行地点|查询时间 HKT|来源|后续情况|操作',list.map((e,i)=>tr([esc(e.places.slice(0,2).join(' → ')),esc(e.queryTime),esc(e.source),esc(e.result),btn(e.review?'查看复核':'复核行程','Journey.review('+i+')','file','slim')])) )}</div></div>`;
  }
  function review(i){
    const e=db.tripReports[i],a=e.rows.find(r=>r.id===e.chosen);
    modal('行程反馈 · '+esc(e.id),`<h3>${esc(e.places.slice(0,2).join(' → '))}</h3><p>${esc(e.queryTime)} HKT · ${esc(e.source)} · 时间预算 ${e.budget} 分钟</p>
      <div class="mt mb">${table('选择|路线|等候|行车及额外耗时|总计',e.rows.map(x=>tr([x===a?'✓':'',esc(x.name),x.delay+' 分钟',x.mins+' 分钟',x.total+' 分钟'],'',x===a?'selected':'')))}</div>
      ${pair([['折返点',esc(e.places[2]||'未使用')],['后续情况',esc(e.result)],['实际总耗时',e.elapsed!==''?esc(e.elapsed)+' 分钟':'未填'],['备注',esc(e.feedback)||'无']])}
      ${e.simulation?pair([['手动模拟','所选方案额外延误 '+e.simulation.delay+' 分钟，合计 '+e.simulation.projected+' 分钟。仅作假设，不计入实际偏差。']]):''}
      <div class="strip mt">缺少逐车轨迹的行程不能用于标记汇流冲突。联网行程填入实际用时并经复核后，可用于估算相同方案的历史偏差。</div>
      ${!e.elapsed&&e.result!=='取消行程'?'<form id="jArrive" class="flex wrap mt"><label class="field">补记实际总耗时（分钟）<input type="number" name="actual" required min="1" max="1440"></label><button class="btn">补记到达</button><small>补记后需重新核对。</small></form>':''}
      ${e.review?`<div class="mt">${pair([['复核人',esc(e.review.person)],['意见',esc(e.review.note)]])}</div>`:
        `<form id="jReview" class="feedback mt"><label class="field">复核人<input name="person" maxlength="35" required></label><label class="field">复核意见<input name="note" required maxlength="300"></label><button class="btn primary">保存人工核对</button></form>`}`,true);
    if($('jArrive'))$('jArrive').onsubmit=ev=>{
      ev.preventDefault();const elapsed=new FormData(ev.target).get('actual');
      const result=+elapsed===a.total?'按预计到达':+elapsed<a.total?'比预计更快':'比预计更慢';
      if(save('补记到达',e.id,n=>{Object.assign(n.tripReports[i],{elapsed,result,review:null,arrivedAt:new Date().toISOString()})})){library();review(i)}
    };
    if($('jReview'))$('jReview').onsubmit=ev=>{
      ev.preventDefault();const f=Object.fromEntries(new FormData(ev.target));if(!f.person.trim()||!f.note.trim())return $('error').textContent='请填写核对人和意见。';
      if(save('行程核对',e.id,n=>{n.tripReports[i].review={...f,time:new Date().toISOString()}})){$('modal').close();library();msg('行程已复核。')}
    };
  }
  function help(){return `<div><h3>香港出行模拟</h3><p>路线与预测来自香港特别行政区政府运输署 ${ext('https://data.gov.hk/en-data/dataset/hk-td-tis_28-traffic-data-tdas','交通数据分析系统')}。查询起点、终点及可选折返点坐标。显示客户端发起查询的香港时间。每 5 分钟更新，可手动刷新。查询失败只为内置行程提供历史样本。${ext('https://www.als.gov.hk/','政府地址查询服务')} 仅在点搜索时接收关键词。</p>
    <p class="mt8">现在、15 和 30 分钟后均请求时间最短路线，另查当前距离最短路线。过海备选仅在接口提供时显示。同一隧道在不同时段的连接道路可能变化。时间预算扣除等待与行驶用时后得到余量，跨时段波动不代表置信区间。无法预判事故、拥堵消散时间或合法转向。掉头推演将两段行程和自填耗时相加，第二段取最近的 15 分钟档。仅供比较，请遵循现场交通指示。</p>
    <p class="mt8">${ext('https://static.data.gov.hk/td/traffic-snapshot-images/code/Traffic_Camera_Locations_Sc.csv','道路快拍位置表')} 来自香港运输署，镜头按与地点的距离排序。图像按需加载，文件时间来自服务器。政府未对本应用的推算背书。行程反馈保存在本机，不会自动训练模型。</p></div>`}
  function leave(){if(running)lastTry=0;running?.abort();running=null;searchJob?.abort();clearPhoto();stopReplay()}
  function tick(){
    if(view!==5||document.hidden)return;
    shotLabel();if(Date.now()-shotAt>=120000)photo();
    if(Date.now()-lastTry>=period&&!running)fetchRoutes();
  }
  setInterval(tick,10000);document.addEventListener('visibilitychange',tick);
  return {simulate,open,leave,reset,fetchRoutes,locate,pick,swap,mode,set,camera,photo,select,replay,report,panel,review,help,explain:()=>modal('出行数据与估算方法',help())};
})();
