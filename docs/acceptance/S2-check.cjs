const {simulate}=require('../../backend/scheduler');
const {generate,experiments}=require('../../backend/server');
const assert=require('node:assert/strict');
const processes=Array.from({length:6},(_,i)=>({pid:'P'+(i+1),arrival:0,service:i<3?80:12,...(i>=3?{ioEvery:1,ioDuration:3}:{})}));
const data={processes,results:{}};
for(const algorithm of ['FCFS','SJF','SRTN','RR','PRIORITY','HRRN','MLFQ']){
  const {events,averages}=simulate({algorithm,processes});
  const delays=events.flatMap((e,i)=>e.reason==='wake'?[events.slice(i+1).find(x=>x.reason==='dispatch'&&x.pid===e.pid).time-e.time]:[]);
  assert.equal(delays.length,33);
  data.results[algorithm]={delays,mean:delays.reduce((a,b)=>a+b,0)/delays.length,averages};
  console.log(algorithm,data.results[algorithm].mean);
}
assert.deepEqual(data,require('./S2-mixed.json'));
const input=generate({});
const {loads:{mixed,...legacyLoads},...standard}=experiments(input);
assert.deepEqual({input,...standard,loads:legacyLoads},require('./S2-experiments.json'));
assert.equal(mixed.comparison.length,7);
for(const {algorithm,wakeWait,...averages} of mixed.comparison){
  const expected=data.results[algorithm];
  assert.deepEqual(wakeWait,{count:expected.delays.length,mean:expected.mean});
  assert.deepEqual(averages,expected.averages);
}
console.log('Standard and mixed workload snapshots match');
let n=0;
for(const algorithm of Object.keys(data.results))for(let seed=0;seed<50;seed++)for(const switchCost of [0,0.5]){
 const input=generate({seed,distribution:seed%2?'uniform':'triangular'}).processes.map((p,i)=>i%2?{...p,ioEvery:2,ioDuration:3}:p);
 const {timeline,rows,averages,wakeWait,events}=simulate({algorithm,processes:input,switchCost});
 const pending=new Map();
 let count=0,total=0;
 for(const e of events){
   if(e.reason==='wake') pending.set(e.pid,e.time);
   if(e.reason==='dispatch' && pending.has(e.pid)){
     total+=e.time-pending.get(e.pid);
     count++;
     pending.delete(e.pid);
   }
 }
 assert.equal(pending.size,0);
 assert.deepEqual(wakeWait,{count,mean:count?total/count:null});
 let t=0;
 for(const s of timeline){assert.equal(s.start,t);assert.ok(s.end>s.start);t=s.end;if(s.kind==='switch')assert.equal(s.end-s.start,switchCost)}
 for(const [i,p] of input.entries()){
  const runs=timeline.filter(x=>x.pid===p.pid),r=rows[i];
  assert.equal(runs.reduce((a,b)=>a+b.end-b.start,0),p.service);
  assert.equal(r.first,runs[0].start);assert.equal(r.completion,runs.at(-1).end);
  assert.equal(r.turnaround,r.completion-p.arrival);assert.equal(r.response,r.first-p.arrival);
  assert.equal(r.weighted,r.turnaround/p.service);assert.equal(r.waiting,r.turnaround-p.service-(i%2?Math.floor((p.service-1)/2)*3:0));
 }
 for(const k of Object.keys(averages))assert.equal(averages[k],rows.reduce((s,p)=>s+p[k],0)/rows.length);
 n++;
}
console.log(n,'timeline and metrics checks passed');
