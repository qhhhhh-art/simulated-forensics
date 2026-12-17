const fs=require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const inline = file => JSON.stringify(JSON.parse(read(file))).replaceAll('<',String.fromCharCode(92)+'u003c');
const data = 'const raw=' + inline('data.json') + ',hk=' + inline('hk.json') +
  ',cameras=' + inline('cameras.json') + ',routeSample=' + inline('route-sample.json') + ';';
const html = [read('index.part').replace('</style>',read('journey.css')+'\n</style>'),
  read('engine.js'),data,read('ui.js'),read('journey.js'),'render();</script></body></html>'].join('\n');
const output=path.resolve(__dirname,'../outputs');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'Mojian.html'),html);
