const {chromium}=require('playwright');
const {createServer}=require('../start.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const {once}=require('node:events');
(async()=>{
 const server=createServer().listen(0,'127.0.0.1');await once(server,'listening');
 let browser;
 try{
   browser=await chromium.launch({channel:'msedge'});
   const page=await browser.newPage({viewport:{width:1440,height:1000}});
   const errors=[],codes=[];page.on('pageerror',e=>errors.push(e.message));
   page.on('response',r=>{if(r.url().endsWith('/api/route'))codes.push(r.status())});
   await page.goto('http://127.0.0.1:'+server.address().port+'/');
   await page.waitForFunction(()=>document.querySelector('.jStatus')?.innerText.includes('联网查询'),null,{timeout:34000});
   await page.locator('#jPhoto img').waitFor({timeout:15000});
   console.log('Live route responses',codes,await page.locator('.jLead').innerText(),await page.locator('#jShot').innerText());
   assert.equal(codes.filter(n=>n===200).length,4);
   await page.screenshot({path:path.join(__dirname,'live.png'),fullPage:true});
   await page.getByText('堵车了怎么办',{exact:true}).click();
   await page.getByLabel('等待时长').selectOption('30');
   await page.locator('#jPhoto img').waitFor({timeout:15000});
   await page.screenshot({path:path.join(__dirname,'live-jam.png'),fullPage:true});
   await page.setViewportSize({width:390,height:844});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=390));
   await page.screenshot({path:path.join(__dirname,'live-phone.png'),fullPage:true});
   await page.locator('.jPlace').first().click();await page.locator('#addressKey').fill('紅磡站');
   await page.locator('#addressForm button').click();await page.locator('.jHit').first().waitFor({timeout:15000});
   console.log('Live address',await page.locator('.jHit').first().innerText());await page.keyboard.press('Escape');
   await page.getByRole('button',{name:'实时路况',exact:true}).click();await page.waitForFunction(()=>!!live&&!busy,null,{timeout:22500});
   console.log('Live speeds',await page.evaluate(()=>[live.time,live.rows.length]));assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
