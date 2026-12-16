'use strict';
const names=['常数项','近距程度','接触时间','纵向趋近','低速状态','匝道合流','含货车'];
const base={name:'V1.0',w:[-3.35,3.25,2.25,1.2,.34,.20,.18],source:'初始规则',ids:[]};
const trial={name:'V2.0',w:[-4.06,3.3,2.2,1.2,-3.7,.18,.18],source:'预设对照',ids:[],demo:true};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),round=(x,n=1)=>Number(x.toFixed(n));
function fwd(p,v,t,acc=0){let s=acc<0?Math.min(t,Math.max(0,v[0]/-acc)):t;return [p[0]+v[0]*s+acc*s*s/2,p[1]+v[1]*t]}
function gap(e,a,b){return Math.hypot(Math.max(0,Math.abs(a[0]-b[0])-(e.a[1]+e.b[1])/2),Math.max(0,Math.abs(a[1]-b[1])-(e.a[2]+e.b[2])/2))}
function predict(e,i,brake=0){const p=e.p[i],q=e.p[i-6],a=p.slice(0,2),b=p.slice(2,4),vel=j=>[Math.max(0,(p[j]-q[j])/.6),(p[j+1]-q[j+1])/.6],va=vel(0),vb=vel(2),back=a[0]<b[0]?0:1;
const at=t=>[fwd(a,va,t,back===0?brake:0),fwd(b,vb,t,back===1?brake:0)];
let d=Infinity,tm=0,ttc=Infinity;for(let j=0;j<=60;j++){let t=j/20,dist=gap(e,...at(t));if(dist<d){d=dist;tm=t}if(dist===0){ttc=t;break}}
let close=(va[0]-vb[0])*(back===0?1:-1),low=clamp((12-(va[0]+vb[0])/2)/8),ramp=+(e.kind==='匝道合流'),heavy=+(e.a[3]===3||e.b[3]===3);
return {i,a,b,va,vb,at,back,d,tm,ttc,low,close,cur:gap(e,a,b),x:[1,Math.exp(-d/2.8),isFinite(ttc)?1-ttc/4:0,clamp(close/4),low,ramp,heavy]}}
const sig=z=>1/(1+Math.exp(-z)),score=(s,m)=>sig(s.x.reduce((a,b,j)=>a+b*m.w[j],0));
function prep(e){e.series=Array.from({length:41},(_,k)=>predict(e,k+10));e.obs=Math.min(...e.p.slice(50,81).map(p=>gap(e,p,p.slice(2))));e.proxy=+(e.obs<4);e.slow=e.series[30].low>=.5;e.truck=e.a[3]===3||e.b[3]===3;return e}
function peak(e,m){let best=-1,s;for(let f of e.series){let t=score(f,m);if(t>best){s=f;best=t}}return {s,v:best,hit:best>=.5}}
function train(labels,prior,weight,steps=100){let w=[...prior.w];for(let i=0;i<steps;i++){let g=w.map(x=>0);for(let [e,y] of labels){let {s,v}=peak(e,{w});s.x.forEach((x,j)=>g[j]+=(v-y)*x*(y?weight:1))} w=w.map((x,j)=>x-.065*(g[j]/labels.length+.16*(x-prior.w[j])))}return w}
function assess(e,m,n,y){let a=peak(e,m),b=peak(e,n),diff=e.series.find(s=>(score(s,m)>=.5)!==(score(s,n)>=.5));return {e,y,a,b,diff,fn:!!(y&&a.hit&&!b.hit),fp:!!(!y&&!a.hit&&b.hit)}}
