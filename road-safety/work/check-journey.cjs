const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const sample=require('./route-sample.json');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../outputs/Mojian.html')).href;
(async()=>{
 const browser=await chromium.launch({channel:'msedge'});
 try{
  const p=await browser.newPage(), errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(9000);
  let online=true,partial=false,requests=[];
  await p.route('https://**/*',r=>{
   const u=r.request().url();
   if(u.includes('/lookup?'))return r.fulfill({json:{SuggestedAddress:[{Address:{PremisesAddress:{GeospatialInformation:{Latitude:'22.32',Longitude:'114.16'},ChiPremisesAddress:{BuildingName:'测试地标'}}}}]}});
   if(!online||!u.endsWith('/api/route'))return r.abort();
   const q=r.request().postDataJSON();requests.push(q);
   if(partial&&q.departIn===30)return r.abort();
   const data=structuredClone(sample.data[q.type==='SD'?'SD':q.departIn]||sample.data[0]);return r.fulfill({json:data});
  });
  const click=t=>p.getByText(t,{exact:true}).first().click(),ready=()=>p.locator('.jStatus .badge.g').waitFor();
  await p.goto(url);await ready();assert.equal(requests.length,4);
  await click('少开一会');assert.match(await p.locator('.jLead').innerText(),/晚 15 分钟/);
  await click('模拟行程');await p.waitForTimeout(400);assert.match(await p.locator('#jSimTime').innerText(),/已过/);
  await click('堵车了怎么办');await p.getByLabel('等待时长').selectOption('30');
  assert.match(await p.locator('.jList').innerText(),/45 分钟后到/);
  await click('模拟合法掉头');await p.locator('.jTurn .link').click();await p.locator('#addressKey').fill('测试');await click('搜索');await p.locator('.jHit').click();await ready();
  assert.equal(await p.locator('.jOption').filter({hasText:'经确认点折返'}).count(),0);
  await p.locator('.jTurn input').check();await ready();await click('经确认点折返');
  assert.match(await p.locator('.jBottom').innerText(),/首段 17 分钟.*额外 3 分钟.*后段 15 分钟/);
  assert.equal(requests.at(-1).departIn,15);await click('记录选择与反馈');await p.locator('[name=elapsed]').fill('39');await click('保存到案例库');await click('复核行程');
  await p.locator('[name=person]').fill('测试');await p.locator('[name=note]').fill('行程核对');await click('保存人工核对');
  await p.reload();await ready();assert(await p.evaluate(()=>db.tripReports.length===1&&db.tripReports[0].review.note==='行程核对'&&testSet().length===0&&trainSet().length===0));
  await click('记录选择与反馈');await click('保存到案例库');await click('复核行程');
  await p.locator('[name=actual]').fill('23');await click('补记到达');assert(await p.evaluate(()=>db.tripReports[0].elapsed==='23'&&!db.tripReports[0].review));
  await p.keyboard.press('Escape');
  await p.evaluate(()=>{const t=db.tripReports[0];db.tripReports=Array.from({length:5},(_,i)=>({...t,review:{},elapsed:String(20+i),queryTime:String(i)}));go(5)});
  await ready();assert.match(await p.locator('.jHistory').innerText(),/5 次复核行程/);
  partial=true;await click('刷新路线');await ready();assert.match(await p.locator('#jMain').innerText(),/暂缺晚 30/);
  online=false;await click('刷新路线');await click('上次结果');assert.equal(await p.locator('.jStatus .badge.g').count(),0);
  await p.reload();await click('示例快照');await p.locator('.jPlace').first().click();await p.locator('#addressKey').fill('测试');await click('搜索');await p.locator('.jHit').click();await click('查询失败');assert.equal(await p.locator('.jOption').count(),0);
  assert.deepEqual(errors,[]);console.log('PASS: departure choice, playback, wait, via confirmation, feedback isolation, partial responses, stale and offline results.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
