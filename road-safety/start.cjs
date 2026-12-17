'use strict';
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const route='https://tdas-api.hkemobility.gov.hk/tdas/api/route';
const html=[path.join(__dirname,'Mojian.html'),path.join(__dirname,'outputs','Mojian.html')].find(p=>fs.existsSync(p));
const valid=p=>p&&Number.isFinite(p.lat)&&p.lat>22&&p.lat<22.7&&Number.isFinite(p.long)&&p.long>113.7&&p.long<114.55;
function createServer(){
  return http.createServer(async(req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort;
    const reply=(code,body='',type='text/plain')=>{
      if(res.destroyed)return;
      res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      res.end(body);
    };
    if(req.headers.host!==host)return reply(403);
    if(req.method==='GET'&&['/','/Mojian.html'].includes(req.url))return fs.readFile(html,(e,b)=>e?reply(404):reply(200,b,'text/html'));
    if(req.method!=='POST'||req.url!=='/api/route')return reply(404);
    if(req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json')return reply(403);
    let body='',input;
    try{
      for await(const chunk of req){body+=chunk;if(body.length>1024)return reply(413)}
      input=JSON.parse(body);
      if(!valid(input.start)||!valid(input.end)||![0,15,30,45,60,75,90].includes(input.departIn)||!['ST','SD'].includes(input.type))return reply(400);
    }catch{return reply(400)}
    const point=({lat,long})=>({lat,long});
    const {start,end,departIn,type}=input;
    const payload=JSON.stringify({start:point(start),end:point(end),departIn,lang:'sc',type});
    for(let attempt=0;attempt<2;attempt++){
      if(res.destroyed)return;
      try{
        const r=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},body:payload,redirect:'error',signal:AbortSignal.timeout(12000)});
        if(r.ok)return reply(200,JSON.stringify(await r.json()),'application/json');
        if(r.status<500)return reply(r.status);
      }catch{}
      if(!attempt)await new Promise(done=>setTimeout(done,300));
    }
    return reply(502);
  });
}
module.exports={createServer};
if(require.main===module){
  if(!html)throw Error('Mojian.html missing');
  const server=createServer();
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Port 18761 is busy. Close the earlier window before restarting.':e.message);process.exitCode=1});
  server.listen(18761,'127.0.0.1',()=>{
    const url='http://127.0.0.1:18761/';
    console.log('Mojian   '+url+'   |   Keep this window open. Press Ctrl+C to stop.');
    if(process.platform==='win32'&&!process.argv.includes('--no-open')){
      const child=spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'});
      child.on('error',()=>console.log('Open '+url+' in a web browser.'));child.unref();
    }
  });
}
