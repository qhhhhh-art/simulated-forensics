'use strict';
const fs=require('node:fs'),path=require('node:path'),z=require('node:zlib'),esbuild=require('esbuild');
process.chdir(__dirname);
const modules=path.resolve(__dirname,'../node_modules');
const lucide=require('lucide');
const read=f=>fs.readFileSync(f,'utf8');
const icon=n=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+lucide[n].map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>').join('')+'</svg>';
const icons=Object.fromEntries('Search X Plus Minus Layers Maximize Minimize MapPin Landmark Route Building2 Focus Trees Waves Ship Check Info MousePointer2 ChevronRight RotateCcw Box Move Compass Mountain Scan Mouse Pointer Navigation Eye EyeOff Map Car Activity Play Pause ChevronDown ChartNoAxesCombined SlidersHorizontal Download'.split(' ').map(k=>[k,icon(k)]));
const generated='generated/';
const modulesInPage={
 './three.core.min.js':'../node_modules/three/build/three.core.min.js',
 'three':'../node_modules/three/build/three.module.min.js',
 '../utils/BufferGeometryUtils.js':'../node_modules/three/examples/jsm/utils/BufferGeometryUtils.js',
 'three/addons/loaders/GLTFLoader.js':'../node_modules/three/examples/jsm/loaders/GLTFLoader.js',
 './render':'render.js','main':'app.js'
};
modulesInPage['./traffic']='flow/controller.js';modulesInPage['./fleet']='flow/fleet.js';
const entries=Object.entries(modulesInPage).map(([name,file])=>{
 const code=esbuild.transformSync(read(file),{target:'es2021',minify:true,format:'cjs',legalComments:'none'}).code;
 return JSON.stringify(name)+':(module,exports,require)=>{'+code+'}';
});
const result='(()=>{const cache={},modules={'+entries.join(',')+'};function require(k){if(!cache[k]){const m=cache[k]={exports:{}};modules[k](m,m.exports,require)}return cache[k].exports} require("main")})();';
const licenses=['../node_modules/three/LICENSE',path.join(modules,'lucide','LICENSE')].map(read).join('\n\n');
const pack=(file)=>z.gzipSync(fs.readFileSync(generated+file),{level:9}).toString('base64');
const page=read('page.html').replace('维港三维沙盘','维港交通推演').replace('<!--DATA-->',()=>read('flow/panel.html')+'<script type="text/plain" id="solver">'+read('flow/engine.cjs')+'</script><!--DATA-->').replace('海面虚线为红隧、西隧走向示意。','点击隧道标签查看入口，透视模式显示水下路线。').replace('九龙半岛　/　湾仔','窝打老道　→　湾仔港湾道').replace('仅用于空间观察，不提供实时导航。','香港运输署 K03 与道路检测器历史快照。模型推演仅供实验。');
const html=page.replace('/*STYLE*/',()=>read('style.css')+read('flow/panel.css')).replace(/@icon\((\w+)\)/g,(_,k)=>icons[k]||(()=>{throw Error(k)})())
 .replace('/*ICONS*/',()=>JSON.stringify(icons)).replace('/*CODE*/',()=>result.replaceAll('</script','<\\/script'))
 .replace('/*LICENSE*/',()=>licenses.replaceAll('&','&amp;').replaceAll('<','&lt;'))
 .replace('<!--DATA-->',()=>['features.json','base.glb','near.glb','fine.glb','shade.bin','corridors.json','flowdata.json','region.json'].map(n=>'<script type="application/octet-stream" id="asset-'+n+'">'+pack(n)+'</script>').join('\n'));
fs.writeFileSync('../index.html',html);
console.log(Buffer.byteLength(html),'bytes, includes all models, search index, styles, icons and runtime');
