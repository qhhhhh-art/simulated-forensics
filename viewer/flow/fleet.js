import * as T from 'three';
import {flowMode,focus,cutaway,trafficView} from './render';
const colors=[0x07ceae,0xffb33e,0x68beff];
export const palette=colors.map(n=>'#'+n.toString(16).padStart(6,'0'));
const clamp=(a,l,h)=>Math.max(l,Math.min(h,a)), mix=(a,b,p)=>a+(b-a)*p;
export function place(r,d,lane=0){
 const k=clamp(Math.floor(d/4),0,r.track.length-2),a=r.track[k],b=r.track[k+1];
 const t=clamp((d-k*4)/Math.min(4,r.length-k*4),0,1),dx=b[0]-a[0],dn=b[1]-a[1],length=Math.hypot(dx,dn)||1;
 const w=(a[4]?1.55*a[3]:0)+lane;
 return {x:mix(a[0],b[0],t)-w*dn/length,n:mix(a[1],b[1],t)+w*dx/length,y:mix(a[2],b[2],t),az:Math.atan2(-dx,dn),lanes:a[3]};
}
function context(scene,data){
 const {v,i,h,r}=data,groups=new Map(),extra=[];
 function mesh(pos,idx,color,layer,shade=false){const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(idx);if(shade)g.computeVertexNormals();const m=new T.Mesh(g,new (shade?T.MeshLambertMaterial:T.MeshBasicMaterial)({color,side:T.DoubleSide,...(shade?{flatShading:true}:{})}));scene.add(m);if(layer)extra.push([m,layer]);return m}
 mesh(v.flatMap(([x,y])=>[x,-.81,-y]),i,0xc9d8bd);
 const p=[],ix=[];
 for(const line of r)for(let j=1;j<line.length;j++){
  const [x,n]=line[j-1],[a,b]=line[j],l=Math.hypot(x-a,n-b);if(!l)continue;
  const s=p.length/3,w=(b-n)/l*3.7,u=(a-x)/l*3.7;
  p.push(x-w,-.48,-n-u,x+w,-.48,-n+u,a-w,-.48,-b-u,a+w,-.48,-b+u);ix.push(s,s+1,s+2,s+1,s+3,s+2);
 }
 mesh(p,ix,0x718f81,'road');
 for(const [z,poly,top] of h){
  const key=Math.floor(poly[0][0]/1400)+'_'+Math.floor(poly[0][1]/1400);if(!groups.has(key))groups.set(key,[[],[]]);
  const [p,i]=groups.get(key),start=p.length/3,k=poly.length;
  for(const [x,y] of poly)p.push(x,z,-y,x,-.65,-y);
  for(const index of top)i.push(start+index*2);
  for(let j=0;j<k;j++){const a=start+2*j,b=start+2*((j+1)%k);i.push(a,b,a+1,b,b+1,a+1)}
 }
 for(const [p,i] of groups.values())mesh(p,i,0x93b7a7,'building',true);
 const sun=new T.DirectionalLight(0xfff7d9,1.85);sun.position.set(-600,900,400);scene.add(sun,new T.HemisphereLight(0xe9fffb,0x94c9c3,2.1));
 return extra;
}
function strip(scene,r,color,index){
 const p=[],a=[],idx=[],u={tail:{value:r.enter},gate:{value:r.enter},dye:{value:new T.Color(color)},mode:flowMode,scale:{value:1},clock:{value:0}};
 for(let j=0;j<r.track.length;j++){
  const d=Math.min(r.length,j*4),pt=place(r,d);let x=Math.cos(pt.az),n=-Math.sin(pt.az);
  for(const sign of [-1,1]){p.push(pt.x,pt.y,-pt.n);a.push(x*sign,n*sign,d,sign)}
  if(j){const k=j*2;idx.push(k-2,k-1,k,k-1,k,k+1)}
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('sideD',new T.Float32BufferAttribute(a,4));g.setIndex(idx);
 const vertexShader=`
 uniform float scale,mode;attribute vec4 sideD;varying vec3 loc;
 void main(){loc=vec3(sideD.z,sideD.w,position.y);vec3 pos=position;
 float radius=max(4.2,scale*(mode==3.?4.3:3.35));pos.xz+=sideD.xy*radius;pos.y+=.15;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);}`;
 const fragmentShader=`
 uniform float scale,tail,gate,mode,clock;uniform vec3 dye;varying vec3 loc;
 void main(){float d=loc.x,k=abs(loc.y);bool jam=d>=tail && d<gate;bool cross=loc.z< -2.;
 vec3 c=mode==3.?vec3(.012,.59,.425):dye;
 if(jam)c=mix(vec3(1.,.05,.016),vec3(1.,.35,.045),smoothstep(0.,.54,(gate-d)/max(1.,gate-tail)));
 float farView=smoothstep(.35,1.55,scale);float dash=step(.52,fract(d/9.));
 vec3 base=vec3(.026,.083,.085);
 if(cross)base=vec3(.009,.039,.057);
 vec3 road=mix(base,c,(jam?.34:.065));
 if(k>.89)road=mix(c,vec3(1.),.34);
 if(k<.026&&dash>.5)road=vec3(.87,.9,.7);
 vec3 ink=k>.73?vec3(.012,.105,.09):c;
 if(!jam && k<.56)ink=mix(ink,vec3(1.),.50*smoothstep(.76,1.,fract((d-clock*13.)/max(38.,scale*24.))));
 if(cross&&mode!=1.&&mode!=2.&&fract(d/max(35.,scale*7.))<.2)ink*=.4;
 gl_FragColor=vec4(mix(road,ink,farView),.99);
 #include <colorspace_fragment>
 }`;
 const m=new T.Mesh(g,new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:u,side:T.DoubleSide,transparent:true,depthWrite:false}));m.material.forceSinglePass=true;m.renderOrder=8+index;scene.add(m);
 return {m,u};
}
function mask(r){
 const n=3072,data=new Uint8Array(n*n);
 for(const row of r)for(const [x,y,z] of row.track){if(z>-.5)continue;
  const u=Math.floor((x+4200)*n/12000),v=Math.floor((6700-y)*n/12000);
  for(let b=-8;b<=8;b++)for(let a=-8;a<=8;a++){
   const j=(v+b)*n+u+a;data[j]=Math.max(data[j],clamp(128+(6-Math.hypot(a+(u+.5)-(x+4200)*n/12000,b+(v+.5)-(6700-y)*n/12000))*32,0,255));
  }
 }
 const texture=new T.DataTexture(data,n,n,T.RedFormat);texture.minFilter=texture.magFilter=T.LinearFilter;texture.needsUpdate=true;cutaway.value=texture;trafficView.value=1;
}
function channel(scene,r){
 const pts=[],idx=[],rgb=[];
 for(let j=0;j<r.track.length;j++){
  const a=place(r,Math.min(j*4,r.length)),k=pts.length/3;
  for(const [w,h] of [[-48,-3.5],[-7,a.y-.35],[7,a.y-.35],[48,-3.5]]){
   pts.push(a.x+Math.cos(a.az)*w,h,-a.n-Math.sin(a.az)*w);
   if(Math.abs(w)>10)rgb.push(.12,.38,.34);else rgb.push(.008,.027,.042);
  }
  if(j&&a.y<.1)for(let i=k;i<k+3;i++)idx.push(i-4,i-3,i,i-3,i+1,i);
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pts,3));g.setIndex(idx);g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));const m=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true}));scene.add(m);return m;
}
export function positionAt(f,j,t){
 const {cells,c}=f,n=cells.length,offset=t*n;
 if(j<c[offset+n-1])return cells[n-1];if(j>=c[offset])return 0;
 let l=0,h=n-1;while(h-l>1){const mid=(l+h)>>1;if(j<c[offset+mid])l=mid;else h=mid}
 return mix(cells[l],cells[h],(c[offset+l]-j-.5)/(c[offset+l]-c[offset+h]));
}
export function makeFleet(ctx,routes,region){
 const {scene:city,opts,state,camera,renderer}=ctx,scene=new T.Scene(),extra=context(city,region),strips=routes.map((r,i)=>strip(scene,r,colors[i],i)),channels=routes.map(r=>channel(city,r));mask(routes);
 // Keep the expensive city pass when only the animated overlay changes at overview scale.
 const cache=new T.WebGLRenderTarget(1,1,{samples:2,depthBuffer:true});let cached='',size=new T.Vector2();
 function render(key,allow){
  const flat=state.h/innerHeight>1.12&&allow&&flowMode.value!==1;
  if(flat){
   renderer.getDrawingBufferSize(size);
   const sig=[...Object.values(state),...Object.values(opts),flowMode.value,size.x,size.y,key].join('|');
   if(sig!==cached){cache.setSize(size.x,size.y);renderer.setRenderTarget(cache);renderer.render(city,camera);renderer.setRenderTarget(null);cached=sig}
   scene.background=cache.texture;renderer.render(scene,camera);
  }else{
   cached='';scene.background=null;renderer.render(city,camera);renderer.autoClear=false;renderer.render(scene,camera);renderer.autoClear=true;
  }
 }
 const dummy=new T.Object3D(),carColors=[0xf9faf3,0xa9cec5,0x274c58,0xd23320,0x4f9290,0xe7dcc2,0x64acaf,0xc1d3d1].map(c=>new T.Color(c));
 function batch(color,order){const m=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial({color,transparent:true,depthWrite:false}),7300);m.frustumCulled=false;m.instanceMatrix.setUsage(T.DynamicDrawUsage);m.renderOrder=order;scene.add(m);return m}
 const body=batch(0xffffff,13),roof=batch(0x1d464c,14),lights=batch(0xff5031,15),halo=batch(0xffcc50,16),all=[body,roof,lights,halo];
 const gold=new T.Color(0xffd052),red=new T.Color(0xef391c),white=new T.Color(0xffffe7);
 function box(m,a,width,height,len,y,dx=0,dz=0,color=null){const az=a.az;dummy.rotation.y=az;dummy.scale.set(width,height,len);dummy.position.set(a.x+dx*Math.cos(az)+dz*Math.sin(az),a.y+y,-a.n-dx*Math.sin(az)+dz*Math.cos(az));dummy.updateMatrix();m.setMatrixAt(m.count,dummy.matrix);if(color)m.setColorAt(m.count,color);m.count++}
 const seen=new Map();let hero=null;
 function update(live,t,mode){
  const scale=state.h/innerHeight,f=Math.floor(t),frac=t-f,far=scale>1.12,top=far||mode===3||mode===2;
  for(const m of all){m.count=0;m.material.depthTest=!top}
  for(const [m,k] of extra)m.visible=opts[k];
  seen.clear();flowMode.value=opts.passage?mode:0;hero=null;
  for(let i=0;i<3;i++){
   const r=routes[i],{m,u}=strips[i];m.visible=opts.passage;m.material.depthTest=!top;channels[i].visible=opts.passage&&(mode===1||mode===2);
   u.scale.value=scale;u.clock.value=t*5;const frames=live?.frames[i];if(!frames){m.visible=false;continue}
   const {c,ids,cells,q}=frames,n=cells.length,offset=f*n,next=Math.min(f+1,live.duration);
   const tail=u.tail.value=r.enter-mix(q[f],q[next],frac);
   if(!opts.passage)continue;
   for(let j=c[offset+n-1];j<c[next*n];j++){
    const id=ids[j],mine=id===live.me;
    const d0=positionAt(frames,j,f),d1=positionAt(frames,j,next),d=mix(d0,d1,frac);
    if(!mine&&far){const last=seen.get(i*10)??Infinity;if(last-d<scale*8)continue}
    const pt=place(r,d);
    const close=scale<.82,truck=id%23===2,bus=id%29===4,big=truck||bus,lanes=Math.min(2,pt.lanes),lane=(j%lanes-(lanes-1)*.5)*3.12;
    const a=lane&&(!far||mine)?place(r,d,lane):pt,brake=d1-d0<11 || (d>tail&&d<r.enter);
    if(mine){hero=a;focus.value.set(a.x,-a.n)}
    if(!mine){
     if(!far&&Math.hypot(a.x-state.x,a.n-state.n)>state.h*(innerWidth/innerHeight+1/Math.sin(state.el*Math.PI/180))*.65+500)continue;
     if((mode===1||mode===2)&&a.y< -3 && !top && Math.hypot(state.x-a.x,state.n-a.n)>state.h*2)continue;
     const key=i*10+(far?0:lane),last=seen.get(key)??Infinity;
     if(last-d<Math.max(far?scale*8:big?10.5:5.2,4))continue;seen.set(key,d);
    }
    const factor=far?Math.max(1,scale*.64):1;
    if(mine){if(far){box(halo,a,scale*3.3,2,scale*5.3,1.45)}else{
     box(body,a,2.03,1.1,4.75,1,0,0,gold);box(roof,a,1.78,.6,3,1.61,0,.12);box(halo,a,1.64,.13,1.86,1.97,0,.16);box(lights,a,1.72,.22,.14,.95,0,2.37)}continue}
    const len=close&&big?9:4.15,w=big?2.23:1.83,h=close&&big?(bus?3.9:2.9):1.25;
    box(body,a,w*factor,h,len*factor,.35+h/2,0,0,far?(brake?red:white):bus?gold:carColors[id%8]);
    if(close){box(roof,a,w*.85,big?.65:.56,len*.65,.35+h,0,.16);if(brake)box(lights,a,w*.82,.28,.16,.86,0,len*.5)}
   }
  }
  for(const m of all){m.visible=m.count>0;if(!m.visible)continue;
   for(const attr of [m.instanceMatrix,m.instanceColor])if(attr){attr.clearUpdateRanges();attr.addUpdateRange(0,m.count*attr.itemSize);attr.needsUpdate=true}
  }
  return hero;
 }
 return {update,body,render};
}
