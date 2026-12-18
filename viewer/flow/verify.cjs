'use strict';
const {create,layout,threshold}=require('./engine.cjs'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const data=require('../generated/flowdata.json'),routes=require('../generated/corridors.json'),paths=require('../../reports/flow-paths.json');
const report={samples:0,scenarios:[],complete:data.rows.filter(r=>r[2].every(Boolean)).length,records:data.rows.length};
const setup=(row)=>routes.map((r,i)=>layout(r,i,row,data.sensors[i]));
for(const row of data.rows){for(const [i,g] of setup(row).entries()){
 assert(g.cells.every((v,k)=>k===0||(v>g.cells[k-1]&&v-g.cells[k-1]<140)));
 assert.equal(g.exit*5,row[1][i]*60);assert.equal(g.cells.at(-1),routes[i].length);
}}
for(const p of paths){assert.equal(p.nodes[0],7772335742);assert.equal(p.nodes.at(-1),6875521369);assert.equal(p.audit.buildingIntersections.length,0);report.samples+=p.audit.samples;assert.equal(new Set(p.nodes).size,p.nodes.length)}
const morning=data.rows.find(x=>x[0]==='09:23');
const run=create({rate:90,seed:42,mine:-1},setup(morning));
const seq=Array.from({length:101},(_,k)=>run(1,k));
report.cross=threshold(seq);report.curve=seq.map(x=>+x.mean.toFixed(6));
assert.deepEqual(run(0,0).routes,run(2,0).routes);assert.deepEqual(run(0,0).routes,seq[0].routes);assert.deepEqual(run(1,55),seq[55]);assert.equal(seq[100].routes[seq[100].target].count,5400);
assert.equal(threshold([{mean:2},{mean:3},{mean:4}]),null);assert.equal(threshold([{mean:2},{mean:1},{mean:3,percent:2}]),2);
function check(clock,rate,p,a,limit=-1,mine=-1,merge=7){const row=data.rows.find(x=>x[0]===clock),net=setup(row),cfg={rate,limit,mine,merge},s=create(cfg,net)(p,a,true);const all=new Set();
 let maxActive=0;const total=s.total;let time=0;
 for(let t=0;t<=s.duration;t++){
  let admitted=0,exits=0,active=0,backlog=0;
  for(let k=0;k<3;k++){
   const f=s.frames[k],c=f.c,n=f.cells.length,at=t*n,g=net[k];admitted+=c[at];exits+=c[at+n-1];active+=c[at]-c[at+n-1];backlog+=f.pending[t];
   for(let j=0;j<n-1;j++){
    const pop=c[at+j]-c[at+j+1];if(pop<0||pop>g.storage[j]||t&&c[at+j]<c[at+j-n])throw Error('storage or reverse flow');
   }
   if(t>0)assert(c[at+g.gate]-c[at+g.gate-n]<=Math.ceil(s.routes[k].cap/12));
  }
  assert.equal(active+exits,admitted);assert.equal(admitted+backlog,Math.min(total,Math.ceil(t*rate/12)));maxActive=Math.max(maxActive,active+backlog);
  if(t===s.duration)assert.equal(exits,total);
 }
 for(const [i,f] of s.frames.entries()){
  assert.equal(f.q.at(-1),0);assert.equal(f.pending.at(-1),0);
  for(const id of f.ids){assert(!all.has(id));all.add(id);const elapsed=s.ends[id]-1-Math.floor(id/(rate/12));assert(elapsed>=net[i].count);time+=elapsed;}
 }
 assert.equal(all.size,total);assert(Math.abs(time/12/total-s.mean)<1e-8);
 assert(Math.abs((s.to-s.from-1)/12-s.mine)<1e-8);if(mine>=0)assert.equal(s.via,mine);
 report.scenarios.push({clock,cfg,p,a,total,maxActive,mean:s.mean,delay:s.delay,via:s.via,mine:s.mine,routes:s.routes});return s;
}
const base=check('09:23',90,0,0),mild=check('09:23',90,1,20),high=check('09:23',90,1,55),split=check('09:23',90,2,55);
assert(mild.mean<base.mean&&high.mean>base.mean);assert(high.routes[1].spill>0);assert(split.mean<high.mean);
for(const i of [0,1,2])check('09:23',90,1,55,-1,i);
check('09:23',120,1,100,1);check('00:00',120,1,100,0);check('17:30',30,2,80);check('08:15',60,0,0);
const limit=check('09:23',90,0,0,1);assert(limit.mean>base.mean);assert(check('09:23',90,0,0,-1,-1,2).mean>base.mean);
const low=create({rate:30},setup(morning));assert.equal(threshold(Array.from({length:101},(_,x)=>low(1,x))),null);
console.log(report.samples,report.scenarios.length,'checks; cross',report.cross,report.scenarios.map(x=>x.maxActive));
fs.writeFileSync(path.join(__dirname,'../../reports/flow-tests.json'),JSON.stringify(report,null,2));
