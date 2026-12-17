const Lab=(()=>{
  let selected='',count=1,index=0;
  const sec=t=>t===null?'未报':(t/10).toFixed(1)+' s';
  const features=names.map((x,i)=>i===0?'基础分':x);
  function controlsText(c){
    return `${c.frames?'同版本对照 '+c.frames.toLocaleString('en-US')+' 帧，差异 '+c.changes+' 帧':'同版本对照暂无样本'}　·　模拟延迟 ${c.knownDelayRecovered?'检出':'失败'}　·　模拟漏报 ${c.knownMissRecovered?'检出':'失败'}`;
  }
  function open(id){
    const e=lookup(id);if(!db.candidate||!e)return;
    if(!testSet().includes(e)&&e.local)return msg('导入案例需先复核并分入独立验收集。');
    mode=testSet().includes(e)?1:0;selected=id;count=1;
    index=bestFeature(assess(e,db.model,db.candidate,mode?truth(e):e.proxy));go(4);
    $('timing')?.scrollIntoView({block:'center'});
  }
  function bestFeature(r){return names.indexOf(evidence(r)[0].name)}
  function choose(id){selected=id;const r=compare().find(r=>r.e.id===id);if(r)index=bestFeature(r);refresh()}
  function refresh(){const node=$('timing');if(node)node.innerHTML=panel(compare())}
  function panel(ar){
    if(!ar.length)return '<div class="muted">当前没有可比较的样本。</div>';
    const m=db.model,n=db.candidate,s=Timing.summarize(ar,m,n);
    // Promote delays which survive both alert definitions. Leave negative results visible.
    const late=s.delays.filter(d=>d.positive&&d.delay>0).sort((a,b)=>Math.min(b.confirmedDelay||0,b.delay)-Math.min(a.confirmedDelay||0,a.delay)||b.delay-a.delay);
    const ids=[...new Set([...late.map(d=>d.id),...ar.filter(isWorse).map(r=>r.e.id),...ar.map(r=>r.e.id)])];
    if(!ids.includes(selected)){selected=ids[0];index=bestFeature(ar.find(r=>r.e.id===selected))}
    const r=ar.find(x=>x.e.id===selected),e=r.e;
    const exp=Timing.experiment(ar,m,n,index,count),c=Timing.controls(ar,m);
    const models=[m,n,Timing.substitute(n,m,index),Timing.substitute(m,n,index)];
    const traces=models.map(t=>Timing.trace(e,t,count));
    const [a,b,back,reverse]=traces.map(t=>t.first);
    const gap=a===null||b===null?null:b-a;
    const title=gap===null?(a===null?b===null?'均未报警':'仅候选报警':'仅当前报警'):gap===0?'同时报警':`候选${gap>0?'晚':'早'} ${sec(Math.abs(gap))}`;
    const affected=s.delays.find(t=>t.id===selected);
    const detail=affected.delay>0?(affected.confirmedDelay===null?'连续确认时至少一版未报警。':affected.confirmedDelay>0?'连续 3 帧确认后仍晚 '+sec(affected.confirmedDelay)+'。':'连续 3 帧确认后不再延迟。'):r.fn?'按单帧规则，候选漏掉了这次预警。':r.fp?'按单帧规则，候选新增一次误报。':'以蓝色为当前版本，橙色为候选版本。';
    const labels=[m.name,n.name,'候选换旧值','当前换新值'];
    const onsets=[...new Set([...late.slice(0,1),...late.slice().sort((a,b)=>b.delay-a.delay).slice(0,1),...late.slice(1,2)].map(d=>d.id))].slice(0,2).concat(ar.filter(isWorse).slice(0,2).map(r=>r.e.id));
    const data=traces.map((t,i)=>`<div class="aLine"><b>${labels[i]}</b><div class="aTrack ${i===1||i===2?'candidate':''}" aria-hidden="true">${t.strip.map((v,k)=>`<i class="v${v}" title="${sec(k+10)} · ${v===2?'报警':v?'待确认':'未达阈值'}"></i>`).join('')}</div><strong>${sec(t.first)}</strong></div>`).join('');
    const rows=exp.totals.map((x,i)=>tr([labels[i],x.falseAlarms,x.misses,x.newMisses,x.late]));
    return `<div class="row wrap"><div><h2>报警时间对照</h2><p class="note mt8">两版都报出的${mode?'风险':'近距'}案例中，${s.late} 段首报推迟，${s.persistent} 段在两种规则下都推迟。</p></div>
      ${tabs(['首次达标','连续 3 帧确认'],count===1?0:1,j=>'Lab.rule('+(j?3:1)+')')}</div>
      <div class="flex wrap mt">${onsets.map(id=>`<button class="aChip ${id===selected?'on':''}" onclick="Lab.choose('${id}')">${id} · ${late.some(t=>t.id===id)?'延迟':ar.find(x=>x.e.id===id).fn?'漏报':'误报'}</button>`).join('')}
      <select aria-label="对照案例" onchange="Lab.choose(this.value)">${ids.map(id=>`<option value="${id}" ${selected===id?'selected':''}>${id} · ${lookup(id).kind}</option>`).join('')}</select></div>
      <div class="aSplit mt"><div><div class="aHeadline row wrap"><h3>${title}</h3><span>${detail}</span></div>
      <div class="aLine aAxis"><span>版本</span><div class="row"><span>1 s</span><span>2 s</span><span>3 s</span><span>4 s</span><span>5 s</span></div><span>首报</span></div>${data}
      <div class="row wrap"><small>每格 0.1 秒，灰色未达标${count===3?'，斜纹为待确认，第三帧起计时':''}。</small>${btn('回放分歧帧',`selectEvent('${e.id}',${r.diff?.i??a??b??r.a.s.i})`,'play','slim')}</div></div>
      <div class="aTest"><div class="row wrap"><b>只交换一个参数</b><select aria-label="实验参数" onchange="Lab.feature(+this.value)">${features.map((f,j)=>`<option value="${j}" ${j===index?'selected':''}>${f}</option>`).join('')}</select></div>
      <p>${features[index]}从 ${m.w[index].toFixed(3)} 变为 ${n.w[index].toFixed(3)}。换回后，候选${back===null?'未报警':'在 '+sec(back)+' 首报'}。反向交换后，当前版${reverse===null?'未报警':'在 '+sec(reverse)+' 首报'}。</p>
      <small>同一批 ${ar.length} 段的结果 · 仅用于诊断</small>${table('版本|误报|漏报|新增漏报|晚报',rows)}</div></div>
      <div class="row wrap aFoot"><small>${controlsText(c)}。${count===3?'上方总览与发布审核仍按首次达标统计。':''}</small><button class="more" onclick="diagnose('${e.id}')">查看逐项证据 ${ic('right',14)}</button></div>`;
  }
  function operator(e){
    const n=db.candidate;
    if(!n||e.local&&!testSet().includes(e))return '';
    const a=Timing.trace(e,db.model).first,b=Timing.trace(e,n).first;
    return `<div class="aOperator row wrap"><div class="flex wrap">${badge('离线对照','b')}<strong>首次报警</strong> ${db.model.name}　${sec(a)}　·　${n.name}　${sec(b)} ${b!==null&&a!==null&&b>a?badge('晚 '+sec(b-a),'o'):''}</div>${btn('对照原因',`Lab.open('${e.id}')`,'compare','slim')}</div>`;
  }
  return {open,panel,choose,operator,rule:k=>{count=k;refresh()},feature:j=>{index=j;refresh()},reset:()=>{selected='';count=1;index=0}};
})();
