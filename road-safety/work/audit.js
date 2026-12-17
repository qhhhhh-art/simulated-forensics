// The user keeps the displayed digest separately if they need an independent reference.
const Audit=(()=>{
  async function digest(obj){
    const bytes=new TextEncoder().encode(JSON.stringify(obj));
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,'0')).join('');
  }
  function inputs(rows,manual){
    return rows.map(({e,y})=>({id:e.id,ts:e.ts,kind:e.kind,a:e.a,b:e.b,p:e.p,label:y,review:manual?fb(e).reviewedAt:null}));
  }
  async function create(manual){
    const rows=compare(manual),data=inputs(rows,manual),m=db.model,n=db.candidate;
    if(!n)throw Error('请先生成候选版本。');
    const report=reportObj(manual);
    const experiments=[1,3].flatMap(k=>names.map((_,j)=>Timing.experiment(rows,m,n,j,k)));
    const payload={format:'mojian-audit/1',report,experiments,engine:engineHash,
      source:manual?'复核验收集':'NGSIM US-101',threshold:.5,intervalMs:100,firstFrame:10,lastFrame:50,
      inputSha256:await digest(data),modelSha256:await digest([m.w,n.w])};
    return {payload,sha256:await digest(payload)};
  }
  async function verify(file,expected=''){
    if(!file?.payload||file.payload.format!=='mojian-audit/1'||typeof file.sha256!=='string')throw Error('请选择从回归验收导出的新版报告。');
    if(await digest(file.payload)!==file.sha256)throw Error('报告内容与所附校验值不一致，可能被改动。');
    if(expected&&expected.trim().toLowerCase()!==file.sha256)throw Error('和另存的原校验值不同。');
    if(!db.candidate)return '文件校验通过。本机暂无候选模型，无法复算。';
    const manual=file.payload.source==='复核验收集',now=(await create(manual)).payload;
    for(const [k,label] of [['engine','引擎'],['modelSha256','模型参数'],['inputSha256','案例或标签']])if(now[k]!==file.payload[k])return '文件校验通过。本机'+label+'不同，无法直接比对。';
    const comparable=x=>({...x,report:{...x.report,ts:null}});
    if(await digest(comparable(now))!==await digest(comparable(file.payload)))throw Error('校验值匹配，但本机复算结果或审核状态不同。');
    return '文件校验通过，本机逐例复算一致。'+(expected?'已匹配另存的原校验值。':'请同时核对独立保存的原校验值。');
  }
  async function exportFile(){
    if(!db.candidate)return logs();
    try{
      const file=await create(mode);download('模鉴-回归报告.json',file);
      modal('回归报告已生成',`<p>已包含模型参数、输入摘要、逐例结论、双向实验和自检。请单独保存以下 SHA-256，便于之后识别改动。</p><p class="aHash mt">${file.sha256}</p><p class="note mt">校验值不证明发布者身份。报告不包含逐车坐标，复算需保留本地案例。审核结果与当前时间规则分开记录。</p>`);
    }catch(e){msg('未导出报告。'+e.message)}
  }
  function check(){
    modal('核验离线报告',`<form id="auditVerify" class="stack"><label class="field">回归报告 JSON<input name="report" type="file" accept=".json" required></label><label class="field">另存的原校验值（可选）<input name="hash" maxlength="64" placeholder="SHA-256"></label><button class="btn primary">核验并复算</button><div id="outcome" role="status"></div><small>只在本地读取。没有独立保存的校验值时，无法排除文件和所附摘要被一起替换。</small></form>`);
    $('auditVerify').onsubmit=async ev=>{
      ev.preventDefault();const form=new FormData(ev.target),f=form.get('report'),out=$('outcome');out.textContent='正在检查…';
      try{if(f.size>24000000)throw Error('文件过大。');out.textContent=await verify(JSON.parse(await f.text()),form.get('hash').trim());out.className='strip'}
      catch(e){out.className='strip danger';out.textContent=e instanceof SyntaxError?'无法读取 JSON 文件。':e.message}
    };
  }
  return {create,verify,exportFile,check};
})();
