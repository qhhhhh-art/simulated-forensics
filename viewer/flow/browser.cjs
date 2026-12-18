const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),report=[],problems=[];
const output=path.join(root,'test-results');
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const b=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined,headless:true});
 try{for(const width of [1440,390,1366]){
 const p=await b.newPage({offline:true,viewport:{width,height:width===390?844:width===1366?768:900},hasTouch:width===390,reducedMotion:width===1366?'no-preference':'reduce'});
 const log={width};report.push(log);const t0=Date.now();
 p.on('pageerror',e=>{console.error(e);problems.push(String(e))});p.on('console',m=>{if(m.type()==='error'||m.type()==='warning'){console.log(m.type(),m.text().slice(0,800));if(m.type()==='error')problems.push(m.text().slice(0,300))}});
 p.on('request',req=>{if(/^https?:/.test(req.url()))problems.push('external request '+req.url())});
 p.setDefaultTimeout(38000);
 await p.goto(pathToFileURL(path.join(root,'index.html')).href+'#check');
 const ready=async()=>{await p.waitForFunction(()=>window.flowTest?.state.live&&flowTest.state.complete===flowTest.state.serial);await p.waitForTimeout(160)};
 const snap=async name=>{await p.waitForTimeout(350);await p.screenshot({path:path.join(output,'flow-'+width+'-'+name+'.png')})};
 const view=async()=>p.evaluate(()=>{const {live,mode,tick,vehicles,hero,curve,cross}=flowTest.state;return {mode,tick,vehicles,hero,mean:live.mean,percent:live.percent,policy:live.policy,cross,peak:Math.max(...live.routes.map(v=>v.peak)),stats:mapTest.stats()}});
 await ready();log.startMs=Date.now()-t0;log.start=await view();assert(log.start.vehicles>40);console.log('loaded',width,log.startMs,log.start);await snap('start');
 if(width===1366){
  await p.waitForTimeout(1200);assert((await view()).tick>log.start.tick);await p.click('#play');
  await p.click('[data-mode="1"]');await p.locator('#scrub').fill('422');await p.waitForTimeout(360);
  log.inside=await view();assert(log.inside.hero.y< -5&&log.inside.vehicles>1);
  await p.click('[data-mode="0"]');await p.waitForFunction(()=>!mapTest.stats().moving);await p.waitForTimeout(230);
  await p.evaluate(()=>{const a=document.querySelector('#adoption');for(let j=0;j<=100;j++){a.value=j;a.dispatchEvent(new Event('input'))}});await ready();assert.equal((await view()).percent,100);
  await p.click('[data-mode="3"]');await p.waitForFunction(()=>!mapTest.stats().moving);await snap('heat');console.log('autoplay and rapid updates OK');await p.close();continue;
 }
 await p.click('[data-mode="1"]');await snap('follow');
 await p.locator('#scrub').fill('422');await p.waitForTimeout(150);assert((await view()).hero.y< -5);await snap('inside');
 await p.locator('#scrub').fill('354');
 await p.click('[data-mode="2"]');await snap('cut');await p.click('[data-mode="2"]');await p.click('[data-mode="2"]');await snap('east');
 await p.click('[data-mode="3"]');await snap('heat');
 await p.click('[data-mode="0"]');await p.click('#openLab');await p.waitForFunction(()=>!!flowTest.state.curve);log.cross=await p.evaluate(()=>flowTest.state.cross);await snap('data');assert.equal(log.cross,require('../../reports/flow-tests.json').cross);
 await p.selectOption('#myRoute','1');await ready();assert.equal(await p.evaluate(()=>flowTest.state.live.via),1);
 await p.selectOption('#restriction','1');await ready();await p.selectOption('#demand','120');await ready();
 await p.click('#closeLab');await p.click('#queue');await snap('queue');await p.click('[data-mode="0"]');
 for(const k of [0,2,1]){await p.click('[data-policy="'+k+'"]');await ready();assert.equal((await view()).policy,k)}
 for(const val of [100,0,40]){await p.locator('#adoption').fill(String(val));await ready();assert.equal((await view()).percent,val)}
 await p.locator('#history').fill('17:30');await ready();await p.locator('#scrub').fill('350');await p.click('#play');
 const f=await p.evaluate(()=>[performance.now(),mapTest.stats().frames]);await p.waitForTimeout(3000);log.fps=await p.evaluate(([t,x])=>Math.round((mapTest.stats().frames-x)*1000/(performance.now()-t)),f);
 await p.click('#play');await p.waitForTimeout(240);log.end=await view();assert(log.end.tick>350);const frames=log.end.stats.frames;await p.waitForTimeout(290);assert.equal((await view()).stats.frames,frames);
 await p.click('#openLab');const dl=p.waitForEvent('download');await p.click('#saveData');const record=JSON.parse(fs.readFileSync(await (await dl).path(),'utf8'));assert.equal(record.snapshot[0],'17:30');
 await p.click('#closeLab');await p.click('#layers');await p.click('#opt-passage');await p.waitForTimeout(180);assert.equal((await view()).vehicles,0);await p.click('#opt-passage');await p.click('#layers');await p.click('#find');await p.fill('#query','中银大厦');await p.click('#results button:first-child');await p.waitForTimeout(500);assert((await view()).stats.selected!==null);
 assert.equal(log.start.peak,require('../../reports/flow-tests.json').scenarios[2].routes[1].peak);console.log('ok',width,log.fps,log.cross);await p.close();
 }}finally{await b.close();fs.writeFileSync(path.join(output,'flow-browser.json'),JSON.stringify({report,problems},null,2))}
 assert.deepEqual(problems,[]);
})().catch(e=>{console.error(e);process.exitCode=1});
