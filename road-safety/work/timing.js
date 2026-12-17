// Scoring time is in tenths of a second. Confirm on the last required frame.
const Timing=(()=>{
  function trace(e,m,count=1){
    let run=0, first=null;
    const strip=e.series.map(s=>{
      const probability=score(s,m);
      run=probability>=.5?run+1:0;
      if(run>=count&&first===null)first=s.i;
      return run>=count?2:run?1:0;
    });
    return {first,strip};
  }
  function substitute(m,n,index){return {w:m.w.map((v,i)=>i===index?n.w[i]:v)}}
  function experiment(rows,m,n,index,count){
    const models=[m,n,substitute(n,m,index),substitute(m,n,index)];
    const totals=models.map(()=>({falseAlarms:0,misses:0,newMisses:0,late:0}));
    const cases=rows.map(({e,y})=>{
      const ticks=models.map(model=>trace(e,model,count).first);
      ticks.forEach((tick,j)=>{
        const t=totals[j];
        if(!y&&tick!==null)t.falseAlarms++;
        if(y&&tick===null)t.misses++;
        if(y&&ticks[0]!==null){
          if(tick===null)t.newMisses++;
          else if(tick>ticks[0])t.late++;
        }
      });
      return {id:e.id,ticks};
    });
    return {index,feature:names[index],count,totals,cases};
  }
  function controls(rows,m){
    const clone={w:[...m.w]};let frames=0,changes=0;
    for(const {e} of rows)for(const s of e.series){frames++;if(score(s,m)!==score(s,clone))changes++}
    // Fixed synthetic inputs with known crossing times. No real label is modified.
    const unit={w:[-.5,1,0,0,0,0,0]}, shifted={w:[-.9,1,0,0,0,0,0]};
    const fake={series:[0,.6,.7,.8,.99,1,1].map((v,i)=>({i:i+10,x:[1,v,0,0,0,0,0]}))};
    const [a,b]=[1,3].map(k=>experiment([{e:fake,y:1}],unit,shifted,0,k).cases[0].ticks);
    const known=JSON.stringify([a,b])==='[[11,14,11,14],[13,16,13,16]]';
    const miss=experiment([{e:fake,y:1}],unit,{w:[-2,1,0,0,0,0,0]},0,1);
    const found=miss.totals[1].newMisses===1&&miss.totals[2].misses===0&&miss.totals[3].newMisses===1;
    return {frames,changes,knownDelayRecovered:known,knownMissRecovered:found,ok:changes===0&&known&&found};
  }
  function summarize(rows,m,n){
    const byCount=[1,3].map(count=>experiment(rows,m,n,0,count));
    const delays=byCount[0].cases.map(({id,ticks},i)=>{
      const delta=([a,b])=>a===null||b===null?null:b-a;
      return {id,positive:!!rows[i].y,delay:delta(ticks),confirmedDelay:delta(byCount[1].cases[i].ticks)};
    });
    return {delays,late:delays.filter(d=>d.positive&&d.delay>0).length,
      persistent:delays.filter(d=>d.positive&&d.delay>0&&d.confirmedDelay>0).length};
  }
  return {trace,substitute,experiment,controls,summarize};
})();
