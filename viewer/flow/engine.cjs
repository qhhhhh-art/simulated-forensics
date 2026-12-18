'use strict';
// Five-second integer CTM. Cumulative boundary counts also identify every FIFO vehicle.
const DT=5,STEPS=720,round=Math.round;
function uniform(i,s){let x=Math.imul(i+12345,s)|0;x=Math.imul(x^(x>>>16),0x45d9f3b);x=Math.imul(x^(x>>>16),0x45d9f3b);return ((x^(x>>>16))>>>0)/4294967296}
function layout(r,i,row,station){
 const [,m,obs]=row,pre=Math.max(10,m[i]*12),post=Math.ceil((r.length-r.exit)/[10,11,12][i]/DT),a=Math.round(pre*r.enter/r.exit),b=pre-a;
 const at=station.at,seg=360,slow=obs[i]?.[0],cells=[0];
 const fill=(end,n)=>{const start=cells.at(-1);for(let k=1;k<=n;k++)cells.push(start+(end-start)*k/n)};
 // Fit a short observed approach, preserve the published time to the exit. Blend and bound noisy spot speeds.
 const local=slow?Math.max(4,Math.min(23,slow/3.6)):r.enter/(a*DT);
 const n=Math.max(3,Math.min(round(a*.26),round(seg/(DT*local))));
 const before=Math.max(1,Math.min(a-n-2,round((at-seg/2)/(r.enter-seg)*(a-n))));
 // Common OSM diverges at nodes 4860301263 and 4860320025. The two
 // island-bound streams meet at node 587640043, 882 m before Harbour Road.
 fill(71.41,2);if(i!==0)fill(232.66,4);
 fill(at-seg/2,before-(i===0?2:6));fill(at+seg/2,n);fill(r.enter,a-before-n);fill(r.exit,b);
 if(i!==1){fill(r.length-882.3,post-17);fill(r.length,17)}else fill(r.length,post);
 const count=cells.length-1,storage=[],supply=[];
 for(let j=0;j<count;j++){
  const length=cells[j+1]-cells[j];
  // Effective approach storage includes parallel feeder lanes. The five-second cell
  // discretisation must admit one demand packet and one receiving packet.
  const w=Math.min(1,DT*5/length);
  storage.push(Math.max(Math.ceil(8*(1+1/w)),Math.floor(length*4/7)));
  supply.push(w);
 }
 return {cells,storage,supply,gate:a,post,count,cap:[4.5,4,3.6][i],exit:pre,length:r.length,at,modelSpeed:seg*3.6/(n*DT)};
}
function create(cfg,roads){
 const rate=cfg.rate??90,per=rate/12,total=round(STEPS*per),me=cfg.me??Math.floor(total*.28);
 const caps=roads.map((r,i)=>r.cap*(cfg.limit===i ? .6 : 1));
 const seed=cfg.seed??42;
 const roster=Array.from({length:total},(_,id)=>({at:Math.floor(id/per),id,
  rank:uniform(id+seed,5503),pref:roads.map((r,i)=>-Math.log(-Math.log(.000001+.999998*uniform(id+seed,4813+i*3572)))*94+[55,0,0][i])}));
 // Exactly the same drivers and the same order of adoption for every counterfactual.
 roster.slice().sort((a,b)=>a.rank-b.rank).forEach((a,i)=>a.order=i);
 const target=roads.reduce((p,r,i)=>r.count<roads[p].count?i:p,0);
 const max=STEPS+Math.ceil(total/Math.min(...caps))+Math.max(...roads.map(r=>r.count))*3+1000;
 function run(policy,percent,record=false){
  const follow=round(total*percent/100),save=record,via=new Uint8Array(total),end=new Uint16Array(total),sim=roads.map((r,i)=>{
   const n=r.count;
   return {...r,cap:caps[i],ids:new Uint16Array(total),population:0,fifo:new Int32Array(n+1),flow:new Int32Array(n+1),
    series:save?new Uint16Array(max*(n+1)):null,queue:save?new Float32Array(max):null,backlog:save?new Uint16Array(max):null,
    peak:0,peakAt:0,first:-1,spill:-1,carry:new Float32Array(n),wait:0,mins:0,peakPending:0,sharedWait:0,history:new Uint16Array(36)};
  });
  let done=0,next=0,t=0,minutes=0,loss=0,changed=0;
  const cost=[0,0,0],token=[0,0,0],vol=[0,0,0];
  // Two common approaches and a downstream merge. Meter simultaneous
  // proposals before committing any boundary counts. Rotate tie priority.
  const common=[{ids:[0,1,2],at:0,end:2,slots:10},{ids:[1,2],at:2,end:6,slots:9},{ids:[0,2],at:-17,end:0,slots:cfg.merge??7}];
  function meter(group,at){
   const {ids,slots}=group,first=sim[ids[0]],index=at<0?first.count+at:at;
   let available=first.storage[index],asked=0;
   for(const i of ids){const r=sim[i],j=at<0?r.count+at:at;available-=r.fifo[j]-r.fifo[j+1];asked+=r.flow[j]}
   let excess=asked-Math.min(slots,Math.floor(available*first.supply[index]+1e-7));
   if(available<0)throw Error('共用路段超出存储上限');
   if(excess<=0)return;
   for(let k=t;excess>0;k++){
    const r=sim[ids[k%ids.length]],j=at<0?r.count+at:at;
    if(r.flow[j]>0){r.flow[j]--;r.sharedWait++;excess--}
   }
  }
  while(done<total){
   if(++t>=max)throw Error('车辆未清空');
   for(let i=0;i<3;i++){
    const r=sim[i];vol[i]=0;
    const lag=Math.max(0,r.population-r.fifo[r.gate]-r.gate*r.cap);
    cost[i]=r.count+Math.max(r.wait,lag/r.cap);
   }
   while(next<total&&roster[next].at===t-1){
    const a=roster[next++];let orig=0,best=Infinity;
    for(let i=0;i<3;i++){const score=cost[i]-a.pref[i];if(score<best){best=score;orig=i}}
    let k=orig;
    if(a.order<follow&&policy===1)k=target;
    if(a.order<follow&&policy===2){
     let min=Infinity;
     for(let i=0;i<3;i++){
      const r=sim[i];const load=(r.population-(token[i]||0)+1)/(r.cap*Math.min(36,t));
      const score=cost[i]+68*load**3+vol[i]/r.cap;
      if(score<min){min=score;k=i}
     }
    }
    if(a.id===me&&cfg.mine>=0)k=cfg.mine;
    if(k!==orig)changed++;
    via[a.id]=k;const r=sim[k];r.ids[r.population++]=a.id;vol[k]++;
   }
   for(let i=0;i<3;i++){
    const r=sim[i],{count:n,fifo:f,flow:g,gate,storage,supply,carry,cap}=r;
    if(t>=36)token[i]+=r.history[t%36];
    r.history[t%36]=vol[i];
    const q=Math.floor(t*cap+1e-7)-Math.floor((t-1)*cap+1e-7);
    let send=r.population-f[0];
    for(let j=0;j<n;j++){
     const occ=f[j]-f[j+1],space=storage[j]-occ;
     const avail=Math.min(space,space*supply[j]+carry[j]);
     const limit=j===gate?q:10;
     const move=Math.min(send,limit,Math.floor(avail));
     g[j]=move;carry[j]=avail-Math.floor(avail);
     send=occ;
    }
    g[n]=send;
   }
   for(const group of common)for(let k=group.at;k<group.end;k++)meter(group,k);
   for(const r of sim){
    const {count:n,fifo:f,flow:g,gate,storage,cap}=r;const send=g[n];
    for(let j=f[n];j<f[n]+send;j++){
     const id=r.ids[j],time=(t-roster[id].at-1)*DT;
     done++;end[id]=t;minutes+=time;loss+=time-n*DT;r.mins+=time;
    }
    for(let j=0;j<=n;j++)f[j]+=g[j];
    // Measure connected congested cells upstream of the portal, excluding normal free-flow traffic.
    let j=gate,held=0;
    while(j>0){const occ=f[j-1]-f[j];
     if(occ<=Math.ceil(cap) || (occ<storage[j-1]*.45&&occ<=g[j-1]))break;
     held+=Math.max(0,occ-cap);j--;
    }
    const len=r.cells[gate]-r.cells[j];r.wait=(held+r.population-f[0])/cap;
    if(len>0&&r.first<0)r.first=t;
    if(r.cells[j]<=r.at&&r.spill<0)r.spill=t;
    if(len>r.peak){r.peak=len;r.peakAt=t}
    r.peakPending=Math.max(r.peakPending,r.population-f[0]);
    if(save){r.series.set(f,t*(n+1));r.queue[t]=len;r.backlog[t]=r.population-f[0]}
   }
  }
  const result={policy,percent,rate,total,changed,adopters:policy?follow:0,target,me,via:via[me],from:roster[me].at,to:end[me],mine:(end[me]-roster[me].at-1)*DT/60,mean:minutes/(60*total),delay:loss/60,duration:t,
   routes:sim.map(r=>({count:r.population,avg:r.population?r.mins/60/r.population:null,peak:round(r.peak),pending:r.peakPending,sharedVehicleSeconds:r.sharedWait*DT,at:r.peakAt,first:r.first,spill:r.spill,cap:r.cap*12,post:r.post/12,base:r.count/12,speed:r.modelSpeed}))};
  if(save){result.frames=sim.map(r=>({cells:r.cells,gate:r.gate,ids:r.ids.slice(0,r.population),c:r.series.slice(0,(t+1)*(r.count+1)),q:r.queue.slice(0,t+1),pending:r.backlog.slice(0,t+1)}));result.ends=end}
  return result;
 }
 return run;
}
function threshold(series){let better=false;for(let i=1;i<series.length;i++){
 if(series[i].mean<series[0].mean)better=true;
 if(better&&series[i].mean>series[0].mean)return series[i].percent;
}return null}
if(typeof module!=='undefined')module.exports={layout,create,threshold};
else{
 let calc,base,key,scanId=0,cache=new Map();
 self.onmessage=({data:{id,cfg,routes,row,sensors}})=>{
  try{
   const k=JSON.stringify([cfg.rate,cfg.limit,cfg.mine,row[0],cfg.seed]);
   if(k!==key){key=k;calc=create(cfg,routes.map((r,i)=>layout(r,i,row,sensors[i])));base=calc(0,0);cache.clear()}
   const job=++scanId,adoption=cfg.policy?cfg.adoption:0,live=calc(cfg.policy,adoption,true),items=[base,calc(1,adoption),calc(2,adoption)];
   self.postMessage({id,live,items},[live.ends.buffer,...live.frames.flatMap(o=>[o.c.buffer,o.ids.buffer,o.q.buffer,o.pending.buffer])]);
   const p=cfg.policy||1;if(!cache.has(p))cache.set(p,[base]);const a=cache.get(p);
   function next(){if(job!==scanId)return;
    const start=performance.now();while(a.length<=100&&performance.now()-start<28)a.push(calc(p,a.length));
    if(a.length===101)self.postMessage({id,curve:a.map(x=>x.mean),cross:threshold(a)});
    else setTimeout(next,0);
   }next();
  }catch(e){self.postMessage({id,error:String(e)})}
 };
}
