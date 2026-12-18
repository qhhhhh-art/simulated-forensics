import {WebGLRenderer,Scene,OrthographicCamera,Vector2,Vector3,Raycaster,MeshBasicMaterial,Mesh,BufferGeometry,DoubleSide,Frustum,Matrix4} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {setShade,material,distanceScale,layers} from './render';
const $=id=>document.getElementById(id), icons=window.UI_ICONS, canvas=$('city'), viewButtons=[...document.querySelectorAll('[data-shot]')];
const rad=Math.PI/180, clamp=(x,l,h)=>Math.max(l,Math.min(h,x)), v3=new Vector3(), ndc=new Vector2();
const scene=new Scene(),camera=new OrthographicCamera(-1,1,1,-1,5,26000), ray=new Raycaster(),loader=new GLTFLoader(),frustum=new Frustum(),vp=new Matrix4();
const meshList=[],clickable=[],index=new Map(), highlights=[], loaded=new Set(),pending=new Map();
const hot=new MeshBasicMaterial({color:0xff8624,side:DoubleSide,polygonOffset:true,polygonOffsetFactor:-1.8,polygonOffsetUnits:-3,transparent:true,opacity:.77,depthWrite:false});
const tint=hot.clone();tint.opacity=.32;tint.color.set(0xffaf40);tint.forceSinglePass=true;
const opts={labels:true,landmark:true,building:true,road:true,passage:true,grove:true,boat:true};
const switches=[['labels','MapPin','地标名称'],['landmark','Landmark','地标建筑'],['building','Building2','城市建筑'],['road','Route','道路'],['passage','Waves','过海隧道示意'],['grove','Trees','树木'],['boat','Ship','船只']];
const kinds={landmark:['Landmark','城市地标'],building:['Building2','城市建筑'],road:['Route','道路']};
const shots=[[95,595,74,166,32,2510],[328,-265,116,157,30,885],[-1050,-257,130,162,30,1080],[-1185,1880,118,12,32,1120],[1150,1820,56,-16,38,950]];
const pins=[],aliases={HKCEC:'会展中心',BOC_TOWER:'中银大厦',IFC2:'国际金融中心',CENTRAL_PLAZA:'中环广场',ICC:'环球贸易广场',COLISEUM:'香港体育馆',TST_CLOCK_TOWER:'尖沙咀钟楼',CULTURAL_CENTRE:'香港文化中心',HSBC:'汇丰总行',JARDINE:'怡和大厦',INNOVATION_TOWER:'赛马会创新楼',PALACE_MUSEUM:'香港故宫',GOLDEN_BAUHINIA:'金紫荆广场'};
const priority=['HKCEC','IFC2','TST_CLOCK_TOWER','COLISEUM','ICC','CENTRAL_PLAZA','BOC_TOWER','PALACE_MUSEUM','INNOVATION_TOWER','CULTURAL_CENTRE','HSBC','JARDINE','GOLDEN_BAUHINIA'];
const state={x:0,n:0,y:0,az:0,el:40,h:2000};
let renderer,W=innerWidth,H=innerHeight,features=[],selected=null,selectionPoint=null,active=0,frameId=0,transition=null,redrawTimer=0,resizeRatio=1,dragging=false,ready=false,water,lastDetail='',busyTimer,hoverTimer;
let traffic=null;
const narrow=()=>W<730;
function pose(num){const [x,n,y,az,el,h]=shots[num];return {x,n,y,az,el,h:h*Math.max(1,(num===0?1.45:1.18)*H/W)**.49}}
function adapt(){
 W=innerWidth;H=innerHeight;resizeRatio=Math.min(devicePixelRatio,1.65,Math.sqrt(2450000/(W*H)));
 if(traffic)resizeRatio=Math.min(resizeRatio,1.25);renderer.setPixelRatio(resizeRatio);renderer.setSize(W,H,false);if(active!==null&&!transition)Object.assign(state,pose(active));redraw();
}
function cameraUpdate(){
 const {x,n,y,h,el,az}=state,b=el*rad,a=az*rad,r=12000*Math.cos(b);
 camera.left=-h*W/H/2;camera.right=-camera.left;camera.top=h/2;camera.bottom=-h/2;
 camera.position.set(x+Math.sin(a)*r,y+12000*Math.sin(b),-n+Math.cos(a)*r);
 camera.lookAt(x,y,-n);camera.updateProjectionMatrix();camera.updateMatrixWorld();
 frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
 distanceScale.value=h/H;layers.value.x=opts.building?1:0;
 $('dial').style.transform='rotate('+az+'deg)';
 const flat=el>87;$('flat').textContent=flat?'3D':'2D';$('flat').classList.toggle('flat',flat);
 const space=narrow()?70:100, max=space*h/H,power=10**Math.floor(Math.log10(max)),unit=[5,2,1].find(i=>i*power<=max)*power;
 $('scale').firstElementChild.textContent=(unit>=1000?unit/1000+' km':unit+' m');$('scale').lastElementChild.style.width=unit*H/h+'px';
}
async function asset(file){
 let el=$('asset-'+file);const text=el.textContent,block=1<<17,chunks=[];
 for(let i=0;i<text.length;i+=block){const raw=atob(text.slice(i,i+block)),part=new Uint8Array(raw.length);for(let k=0;k<raw.length;k++)part[k]=raw.charCodeAt(k);chunks.push(part)}
 const stream=new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'));
 return new Response(stream).arrayBuffer();
}
async function fetchLevel(level){
 if(loaded.has(level))return;
 if(pending.has(level))return pending.get(level);
 const job=(async()=>{
  const gltf=await loader.parseAsync(await asset(level+'.glb'),'');
  gltf.scene.traverse(obj=>{
   if(!obj.isMesh)return;
   const {layer,spans}=obj.userData;
   obj.material=material(layer);obj.geometry.computeBoundingBox();obj.geometry.computeBoundingSphere();
   if(layer==='road'||layer==='passage')obj.renderOrder=1;
   obj.matrixAutoUpdate=false;meshList.push(obj);
   let prev=0;
   for(const [end,id] of spans){
    if($('solver')&&layer==='building'){
     const fid=features[id]?.[2];
     if(fid==='way/248789530'||fid==='way/1177805147'){
      const pos=obj.geometry.attributes.position,idx=obj.geometry.index;
      for(const v of new Set(idx.array.subarray(prev,end)))pos.setY(v,fid==='way/248789530'?pos.getY(v)-42:6.4+pos.getY(v)*.1);
      pos.needsUpdate=true;obj.geometry.computeBoundingBox();obj.geometry.computeBoundingSphere();
     }
    }
    if(!index.has(id))index.set(id,[]);
    index.get(id).push({obj,start:prev,count:end-prev});prev=end;
   }
  });
  scene.add(gltf.scene);loaded.add(level);
  if(selected!==null)highlight();redraw();
 })();pending.set(level,job);
 try{await job}finally{pending.delete(level)}
}
function detail(){
 const fine=state.h<1350||state.h*W/H<830;
 const near=state.h<2180||state.h*W/H<1850;
 return {near,fine};
}
function scheduleDetail(){
 const need=detail();const wanted=['near','fine'].filter(k=>need[k]&&!loaded.has(k));
 const key=wanted.join('-');if(key===lastDetail)return;lastDetail=key;
 clearTimeout(busyTimer);if(!key){$('busy').hidden=true;return}
 busyTimer=setTimeout(async()=>{
  const t=setTimeout(()=>{$('busy').hidden=false},330);
  try{for(const k of wanted)await fetchLevel(k)}catch(error){failure(error)}finally{clearTimeout(t);$('busy').hidden=true;redraw()}
 },90);
}
function canShow(m,need){
 const {layer,lod}=m.userData;
 if(opts[layer]===false||traffic&&layer==='passage')return false;
 if(lod!=='base'&&!need[lod]&&!(selected!==null&&m.userData.spans.some(s=>s[1]===selected)))return false;
 if(dragging && state.h>1300 && lod!=='base' && layer==='grove')return false;
 return frustum.intersectsBox(m.geometry.boundingBox);
}
function draw(t){
 frameId=0;
 if(transition){
  const {start,duration,from,to}=transition;
  const p=clamp((t-start)/duration,0,1),ease=p*p*(3-2*p);
  for(const k of Object.keys(state))state[k]=from[k]+(to[k]-from[k])*ease;
  if(p>=1){transition=null;state.az%=360}else redraw();
 }
 traffic?.before(t,!!transition);cameraUpdate();const need=detail();clickable.length=0;
 layers.value.y=need.near&&loaded.has('near')?1:0;
 for(const m of meshList){m.visible=canShow(m,need);if(m.visible&&m.userData.spans.length)clickable.push(m)}
 for(const h of highlights)h.visible=h.userData.source.visible;
 if(!transition)scheduleDetail();
 traffic?.paint(t);
 if(traffic)traffic.render([selected,loaded.size,need.near,need.fine].join('/'),!transition&&!dragging);else renderer.render(scene,camera);
 labels();
}
function redraw(){if(!frameId&&ready)frameId=requestAnimationFrame(draw)}
function mark(n){active=n;viewButtons.forEach((b,i)=>{b.classList.toggle('active',n===i);b.setAttribute('aria-pressed',n===i)})}
function moveTo(dest,ms=650){traffic?.detach();
 cancelHover();let to={...state,...dest};
 to.az=state.az+(((to.az-state.az)%360+540)%360-180);
 transition={from:{...state},to,start:performance.now(),duration:matchMedia('(prefers-reduced-motion: reduce)').matches?1:ms};redraw();
}
function shot(num){closePanels();select(null);if(traffic&&num===0){traffic.overview();return}mark(num);moveTo(pose(num))}
function project(x,n,z){v3.set(x,z,-n).project(camera);return [(1+v3.x)*W/2,(1-v3.y)*H/2]}
function makeLabels(){
 for(const key of priority){
  const id=features.findIndex(f=>f[10]===key),b=document.createElement('button');
  b.className='pin';b.innerHTML=icons.Landmark;b.append(aliases[key]);b.dataset.key=key;b.hidden=true;
  b.onclick=()=>{select(id);fly(id)};$('labels').append(b);pins.push({b,id,key});
 }
 water=document.createElement('div');water.className='waterlabel';water.innerHTML='维多利亚港<small>VICTORIA HARBOUR</small>';$('labels').append(water);
}
function labels(){
 const occupied=[];let shown=0;
 if(traffic){for(const b of document.querySelectorAll('#markers button:not([hidden])')){const r=b.getBoundingClientRect();occupied.push([r.left,r.right,r.top])}}
 const max=narrow()?3:state.h>2130?6:8;
 const list=selected===null?pins:[...pins].sort((a,b)=>(b.id===selected)-(a.id===selected));
 for(const {b,id,key} of list){
  let f=features[id],chosen=selected===id;
  const focused=selected!==null&&features[selected][0]==='landmark'&&state.h<1500;
  if(!opts.labels||!opts.landmark||shown>=max||(!chosen&&(focused||state.h>1900&&priority.indexOf(key)>6))){b.hidden=true;continue}
  let [x,y]=project(f[3],f[4],f[5]);y-=narrow()?45:47;
  const w=aliases[key].length*(narrow()?11:12)+(narrow()?32:40),l=x-w/2,r=x+w/2;
  if(traffic&&y>H-260||l<8||r>W-8||y<(narrow()?75:98)||y>H-142||r>W-94&&Math.abs(y-H/2)<155||occupied.some(([a,c,h])=>l<c+9&&r>a-9&&Math.abs(y-h)<53)){b.hidden=true;continue}
  occupied.push([l,r,y]);shown++;b.hidden=false;b.classList.toggle('selected',chosen);
  b.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) translateX(-50%)';
 }
 const [x,y]=project(-585,492,0);
 water.hidden=!opts.labels||state.h<1750||x<90||x>W-90||y<105||y>H-135||occupied.some(([l,r,h])=>x+78>l&&x-78<r&&Math.abs(y-h)<61);
 water.style.transform='translate3d('+Math.round(x)+'px,'+Math.round(y)+'px,0) translate(-50%,-50%)';
}
function hit(x,y){
 ndc.set(x/W*2-1,1-y/H*2);ray.setFromCamera(ndc,camera);
 const nearest=ray.intersectObjects(clickable,false)[0];if(!nearest)return null;
 const {object,faceIndex,point}=nearest, a=object.userData.spans;
 let lo=0,hi=a.length-1;while(lo<hi){const m=(lo+hi)>>1;if(a[m][0]<=faceIndex*3)lo=m+1;else hi=m}
 if(point.y<-.9&&object.userData.layer==='road')return null;
 return {id:a[lo][1],point};
}
function highlight(){
 for(const old of highlights){scene.remove(old);old.geometry.deleteAttribute('position');old.geometry.setIndex(null);old.geometry.dispose()}
 highlights.length=0;
 if(selected===null)return;
 for(const {obj,start,count} of (index.get(selected)||[])){
  const g=new BufferGeometry();g.setAttribute('position',obj.geometry.attributes.position);
  g.setIndex(obj.geometry.index);g.setDrawRange(start,count);g.boundingSphere=obj.geometry.boundingSphere;
  const h=new Mesh(g,features[selected][0]==='landmark'?tint:hot);h.userData.source=obj;h.renderOrder=4;scene.add(h);highlights.push(h);
 }
}
function title(f){return f[1]||kinds[f[0]][1]+' · '+f[2].split('/').pop()}
function select(id,point=null){
 cancelHover();selected=id;selectionPoint=point;$('card').hidden=id===null;
 if(id!==null){
  closePanels();const f=features[id],isRoad=f[0]==='road',kind=kinds[f[0]];
  if(!opts[f[0]])toggle(f[0]);
  if(isRoad&&f[8]==='tunnel'&&!opts.passage)toggle('passage');
  $('kind').innerHTML=icons[kind[0]];$('kind').append(isRoad&&f[8]==='tunnel'?'隧道路段 · 走向示意':kind[1]);
  $('name').textContent=title(f);$('measure').textContent=isRoad?'路段长度约':'模型高度约';
  $('length').textContent=f[7]+' m';$('way').textContent=f[2].split('/').pop();
  $('coords').textContent=(22.285+f[4]/111320).toFixed(4)+'° N   '+(114.17+f[3]/(111320*Math.cos(22.285*rad))).toFixed(4)+'° E';
 }
 highlight();redraw();
}
function fly(id){
 if(id===null)return;
 const f=features[id],road=f[0]==='road',tower=f[5]>160,portrait=H/W>1;
 const angles={ICC:20,PALACE_MUSEUM:20,INNOVATION_TOWER:-15,COLISEUM:-20,CULTURAL_CENTRE:-12,TST_CLOCK_TOWER:-18,BOC_TOWER:61,GOLDEN_BAUHINIA:151};
 const az=road?0:angles[f[10]]??(f[4]<500?157:-17),el=road?89.98:tower?26:35;
 let h=clamp(f[6]*(road?1.15:tower?1.66:1.73),175,1850);
 if(portrait)h*=tower?1.42:Math.min(2.45,H/W*1.25);
 if(f[10]==='GOLDEN_BAUHINIA')h=portrait?52:40;
 const focusHeight=road?0:f[5]*.44-(narrow()?.13*h:0);
 mark(null);moveTo({x:f[3],n:f[4]-(road&&narrow()?.12*h:0),y:focusHeight,az,el,h},710);
}
function cancelHover(){clearTimeout(hoverTimer);$('hint').hidden=true;canvas.style.cursor=''}
function closePanels(){if($('resultsPanel'))$('resultsPanel').hidden=true;for(const key of ['finder','options','about'])$(key).hidden=true;for(const k of ['layers','find'])$(k).setAttribute('aria-expanded','false')}
function panel(key,button){const show=$(key).hidden;closePanels();$(key).hidden=!show;$(button).setAttribute('aria-expanded',show);return show}
function toggle(k){
 if(traffic&&k==='passage'&&opts[k])traffic.detach();
 opts[k]=!opts[k];const b=$('opt-'+k);b.setAttribute('aria-pressed',opts[k]);b.lastElementChild.outerHTML=icons[opts[k]?'Eye':'EyeOff'];
 if(selected!==null&&features[selected][0]===k&&!opts[k])select(null);redraw();
}
function setupUI(){
 for(const [id,svg,label] of switches){const b=document.createElement('button');b.id='opt-'+id;b.innerHTML=icons[svg]+label+icons.Eye;b.setAttribute('aria-pressed','true');b.onclick=()=>toggle(id);$('switches').append(b)}
 $('layers').onclick=()=>panel('options','layers');$('help').onclick=()=>panel('about','help');
 $('find').onclick=()=>{if(panel('finder','find')){$('query').value='';search();$('query').focus()}};
 $('query').oninput=search;$('query').onkeydown=e=>{if(e.key==='Enter')$('results').querySelector('button')?.click()};
 document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('aside').id==='card'?select(null):closePanels());
 $('screen').hidden=!document.fullscreenEnabled;
 $('screen').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen().catch(()=>{$('screen').hidden=true});
 document.onfullscreenchange=()=>{$('screen').innerHTML=icons[document.fullscreenElement?'Minimize':'Maximize'];$('screen').title=document.fullscreenElement?'退出全屏':'全屏'};
 $('in').onclick=()=>zoom(.68);$('out').onclick=()=>zoom(1/.68);$('reset').onclick=()=>shot(0);
 $('focus').onclick=()=>fly(selected);$('compass').onclick=()=>{mark(null);moveTo({az:0})};
 $('flat').onclick=()=>{mark(null);moveTo({el:state.el>87?35:89.98,az:state.el>87?state.az:0})};
 viewButtons.forEach((b,i)=>b.onclick=()=>shot(i));
}
const convert=s=>s.toLowerCase().replace(/[\s·（）()]/g,'').replace(/[灣環廣東區灣場國隧體館紅樓華會業貿際龍園門街車廈臺學長麗島軍總銀]/g,s=>'湾环广东区湾场国隧体馆红楼华会业贸际龙园门街车厦台学长丽岛军总银'['灣環廣東區灣場國隧體館紅樓華會業貿際龍園門街車廈臺學長麗島軍總銀'.indexOf(s)]);
let terms;
function search(){
 const q=convert($('query').value);const rows=$('results');rows.replaceChildren();
 const ids=q?terms.flatMap((t,i)=>t.includes(q)?[i]:[]):priority.map(k=>features.findIndex(f=>f[10]===k));
 if(q){
  const rank=i=>features[i][2].slice(4)===q?0:terms[i].split('|').includes(q)?1:features[i][0]==='landmark'?2:terms[i].startsWith(q)?3:4;
  ids.sort((a,b)=>rank(a)-rank(b));
 }
 $('resultLabel').textContent=q?'搜索结果':'精选地标';$('count').textContent=ids.length>40?'显示前 40 项，共 '+ids.length+' 项':ids.length+' 项';
 for(const i of ids.slice(0,40)){
  const f=features[i],b=document.createElement('button'),span=document.createElement('span');b.dataset.fid=i;
  b.innerHTML=icons[kinds[f[0]][0]];span.textContent=title(f)+(f[0]==='road'?' · '+f[7]+' m':'');b.append(span);b.insertAdjacentHTML('beforeend',icons.ChevronRight);
  b.onclick=()=>{select(i);fly(i);canvas.focus()};rows.append(b);
 }
 if(!ids.length){const p=document.createElement('p');p.textContent='未找到匹配地点，试试地名或编号';rows.append(p)}
 rows.scrollTop=0;
}
function limit(){state.x=clamp(state.x,traffic?-4550:-2600,traffic?8100:3620);state.n=clamp(state.n,traffic?-1750:-1150,traffic?6950:3360);state.az%=360;state.el=clamp(state.el,15,89.98);state.h=clamp(state.h,40,traffic?Math.max(9000,11500*H/W):Math.max(4380,pose(0).h))}
function userMove(){traffic?.detach();transition=null;if(active!==null)mark(null);cancelHover()}
function pan(dx,dy){
 const a=state.az*rad,s=state.h/H,f=dy/Math.sin(state.el*rad);
 state.x-=s*(dx*Math.cos(a)+f*Math.sin(a));state.n+=s*(-dx*Math.sin(a)+f*Math.cos(a));limit();redraw();
}
function zoom(f,x=W/2,y=H/2){
 userMove();const old=state.h;state.h*=f;limit();
 pan((x-W/2)*(state.h-old)/state.h,(y-H/2)*(state.h-old)/state.h);
}
function pointers(){
 const pts=new Map();let moved=false;
 function centre(){const [a,b]=[...pts.values()];return b?[(a.x+b.x)/2,(a.y+b.y)/2,Math.hypot(a.x-b.x,a.y-b.y)]:[a.x,a.y,0]}
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.onpointerdown=e=>{cancelHover();closePanels();canvas.setPointerCapture(e.pointerId);const x=e.clientX,y=e.clientY;pts.set(e.pointerId,{x,y,x0:x,y0:y,pan:e.button!==0||e.shiftKey});moved=pts.size>1};
 canvas.onpointermove=e=>{
  const x=e.clientX,y=e.clientY,p=pts.get(e.pointerId);
  if(!p){
   if(e.pointerType!=='mouse'||transition||pts.size)return;cancelHover();
   hoverTimer=setTimeout(()=>{const target=hit(x,y);if(!target)return;canvas.style.cursor='pointer';const h=$('hint');h.textContent=title(features[target.id]);h.hidden=false;h.style.left=Math.min(W-h.offsetWidth-9,x+14)+'px';h.style.top=Math.max(5,y-44)+'px'},90);return;
  }
  if(!moved&&Math.hypot(x-p.x0,y-p.y0)<4)return;
  userMove();dragging=moved=true;const [ox,oy,d]=centre();p.x=x;p.y=y;const [cx,cy,len]=centre();
  if(len>0&&d>0)zoom(d/len,cx,cy);
  if(p.pan||pts.size>1)pan(cx-ox,cy-oy);
  else{state.az-=(cx-ox)*.32;state.el+=(cy-oy)*.24;limit();redraw()}
 };
 const up=e=>{
  const p=pts.get(e.pointerId);if(!p)return;
  pts.delete(e.pointerId);
  if(!moved&&e.type==='pointerup'&&!p.pan){const picked=hit(e.clientX,e.clientY);select(picked?.id??null,picked?.point)}
  if(!pts.size){dragging=false;redraw()}
 };
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=up;
 canvas.onpointerleave=cancelHover;
 canvas.ondblclick=e=>{const result=hit(e.clientX,e.clientY);if(result){select(result.id,result.point);fly(result.id)}else zoom(.6,e.clientX,e.clientY)};
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(clamp(e.deltaY*(e.deltaMode?16:1)*.0016,-.5,.5)),e.clientX,e.clientY)},{passive:false});
 window.onkeydown=e=>{
  if(e.key==='Escape'){if(!$('finder').hidden||!$('options').hidden||!$('about').hidden)closePanels();else select(null);return}
  if(e.target.tagName==='INPUT'||e.ctrlKey||e.metaKey||e.altKey)return;
  const moves={ArrowLeft:[45,0],ArrowRight:[-45,0],ArrowUp:[0,45],ArrowDown:[0,-45]};
  if(moves[e.key]){e.preventDefault();userMove();pan(...moves[e.key])}
  if(['q','e'].includes(e.key)){userMove();state.az+=e.key==='q'?-7:7;redraw()}
  if(e.key==='/'){e.preventDefault();$('find').click()}
  if(e.key==='Home')shot(0);if(e.key==='+'||e.key==='=')zoom(.8);if(e.key==='-')zoom(1.25);
 };
}
function failure(error){console.error(error);$('loading').hidden=false;$('status').textContent='三维地图未能加载。请用支持 WebGL 2 的新版 Edge 或 Chrome 打开完整文件并开启图形加速。';$('loading').querySelector('button').hidden=false}
async function start(){
 renderer=new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
 renderer.setClearColor(0xddece3);
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();failure(Error('graphics context lost'))});
 canvas.addEventListener('webglcontextrestored',()=>{$('loading').hidden=true;redraw()});
 const [rows,shade]=await Promise.all([asset('features.json'),asset('shade.bin')]);
 features=JSON.parse(new TextDecoder().decode(rows));setShade(shade);await fetchLevel('base');
 terms=features.map(f=>convert([f[1],f[2],f[10],aliases[f[10]]||'',f[2]==='way/958534955'?'红隧 红磡海底隧道':f[2]==='way/1195057122'?'西隧 西区海底隧道':''].join('|')));
 if($('solver')){
  traffic=await require('./traffic').init({scene,camera,asset,opts,icons,project,state,mark,moveTo,redraw,select,closePanels,renderer,stop:()=>{transition=null;mark(null)}});
  switches.find(x=>x[0]==='passage')[2]='过海路线与车流';
 }
 adapt();setupUI();pointers();makeLabels();mark(0);ready=true;if(traffic){traffic.overview(true);$('options').append($('views'));}
 window.addEventListener('resize',adapt);draw(performance.now());
 $('loading').hidden=true;document.body.dataset.ready='true';
 if(location.hash==='#check')window.mapTest={features,loaded,index,hit,project,state,renderer,select,fly,shot,meshList,highlights,stats:()=>({triangles:renderer.info.render.triangles,calls:renderer.info.render.calls,selected,active,moving:!!transition,pending:pending.size,frames:renderer.info.render.frame})};
}
start().catch(failure);
