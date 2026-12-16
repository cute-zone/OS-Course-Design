'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {simulate,model}=require('./scheduler');
const processes=[{pid:'A',arrival:0,service:6,priority:2},
  {pid:'B',arrival:1,service:4,priority:1},{pid:'C',arrival:2,service:1,priority:3}];
test('model',()=>{
  assert.equal(model(processes)[0].left,12);
  assert.throws(()=>model([processes[0],processes[0]]));
});
function check(algorithm,order,first,finish) {
  test(algorithm,()=>{
    const {rows,averages,timeline}=simulate({algorithm,processes});
    assert.equal(timeline.map(x=>x.pid.repeat(x.end-x.start)).join(''),order);
    const expected=processes.map(({pid,arrival,service},i)=>{
      const turnaround=finish[i]-arrival;
      return {pid,first:first[i],completion:finish[i],turnaround,weighted:turnaround/service,
        waiting:turnaround-service,response:first[i]-arrival};
    });
    assert.deepEqual(rows,expected);
    for(const k of ['turnaround','weighted','waiting','response'])
      assert.equal(averages[k],(expected[0][k]+expected[1][k]+expected[2][k])/3);
  });
}
check('FCFS','AAAAAABBBBC',[0,6,10],[6,10,11]);
test('FCFS boundary',()=>{
  const run=(opts)=>simulate({algorithm:'FCFS',processes,...opts});
  assert.equal(run({switchCost:0.5}).rows[2].completion,12);
  assert.equal(run({processes:[processes[2]]}).timeline[0].kind,'idle');
});
check('SJF','AAAAAACBBBB',[0,7,6],[6,11,7]);
test('SJF boundary',()=>{
  const run=(opts)=>simulate({algorithm:'SJF',processes,...opts});
  assert.equal(run({processes:processes.map(p=>({...p,arrival:0}))}).timeline[0].pid,'C');
});
check('SRTN','ABCBBBAAAAA',[0,1,2],[11,6,3]);
test('SRTN boundary',()=>{
  const run=(opts)=>simulate({algorithm:'SRTN',processes,...opts});
  assert.equal(run({processes:[processes[0],{...processes[1],service:5}]}).rows[0].completion,6);
});
check('RR','AABBCAABBAA',[0,2,4],[11,9,5]);
test('RR boundary',()=>{
  const run=(opts)=>simulate({algorithm:'RR',processes,...opts});
  assert.equal(run({quantum:1,switchCost:0.5,processes:[processes[0]]}).rows[0].completion,6);
});
check('PRIORITY','AAAAAABBBBC',[0,6,10],[6,10,11]);
test('PRIORITY boundary',()=>{
  const run=(opts)=>simulate({algorithm:'PRIORITY',processes,...opts});
  assert.equal(run({processes:processes.map(p=>({...p,arrival:0}))}).timeline[0].pid,'B');
});
check('HRRN','AAAAAACBBBB',[0,7,6],[6,11,7]);
test('HRRN boundary',()=>{
  const run=(opts)=>simulate({algorithm:'HRRN',processes,...opts});
  assert.equal(run({processes:processes.map(p=>({...p,arrival:0}))}).timeline[0].pid,'A');
});
check('MLFQ','ABCAABBAAAB',[0,1,2],[10,11,3]);
test('MLFQ boundary',()=>{
  const run=(opts)=>simulate({algorithm:'MLFQ',processes,...opts});
  assert.ok(run({boost:4}).events.some(e=>e.reason==='resetLevels' && e.time===4));
  assert.throws(()=>run({levels:[2,1]}));
});
const {createServer,generate}=require('./server');
test('I/O blocking excludes blocked time from ready waiting',()=>{
  const r=simulate({algorithm:'RR',processes:[{...processes[0],ioEvery:2,ioDuration:3}]});
  assert.equal(r.rows[0].completion,12);
  assert.equal(r.rows[0].waiting,0);
});
test('work conservation and waiting for all policies',()=>{
  for(let seed=1;seed<=10;seed++) {
    const input=generate({seed}).processes.map((p,i)=>i%2?p:{...p,ioEvery:2,ioDuration:3});
    for(const algorithm of Object.keys(require('./scheduler').policies)) {
      const r=simulate({algorithm,processes:input,switchCost:0.5,boost:6});
      r.rows.forEach((row,i)=>{
        const p=input[i];
        const blocked=p.ioEvery?Math.floor((p.service-1)/p.ioEvery)*p.ioDuration:0;
        assert.equal(row.waiting,row.turnaround-p.service-blocked);
        assert.equal(r.timeline.filter(x=>x.pid===p.pid).reduce((s,x)=>s+x.end-x.start,0),p.service);
      });
    }
  }
});
test('no wake is distinct from immediate dispatch after I/O',()=>{
  const job={pid:'X',arrival:0,service:3};
  const run=p=>simulate({algorithm:'RR',quantum:1,processes:[p]}).wakeWait;
  assert.deepEqual(run(job),{count:0,mean:null});
  assert.deepEqual(run({...job,ioEvery:1,ioDuration:2}),{count:2,mean:0});
});
test('wake waiting includes switch time but excludes later RR redispatches',()=>{
  const opts={algorithm:'RR',quantum:1,switchCost:0.5,processes:[
    {pid:'X',arrival:0,service:3,ioEvery:2,ioDuration:1},
    {pid:'Y',arrival:2,service:4}
  ]};
  // X blocks at 2 and wakes at 3. Y runs 2.5–3.5, X starts at 4.
  for(const trace of [true,false])
    assert.deepEqual(simulate(opts,trace).wakeWait,{count:1,mean:1});
});
test('mixed workload responds to boost, cost and arrival order',()=>{
  const {experiments}=require('./server');
  const run=opts=>experiments({processes,...opts}).loads.mixed;
  const base=run({});
  const get=(load,algorithm)=>load.comparison.find(row=>row.algorithm===algorithm).wakeWait;
  assert.deepEqual(get(base,'RR'),{count:33,mean:225/33});
  assert.deepEqual(get(base,'MLFQ'),{count:33,mean:87/33});
  assert.equal(get(run({boost:10}),'MLFQ').mean,137/33);
  assert.equal(get(run({switchCost:0.5}),'MLFQ').mean,230.5/33);
  const reordered=base.processes.map(p=>({...p,arrival:p.ioEvery?0:2}));
  assert.equal(simulate({processes:reordered,algorithm:'MLFQ'}).wakeWait.mean,92/33);
});
test('HTTP endpoints and invalid data',async t=>{
  const server=createServer();
  await new Promise((resolve,reject)=>server.on('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  async function post(path,data,status=200) {
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,
      {method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json'}});
    assert.equal(r.status,status);
    return r.json();
  }
  const data=await post('generate',{});
  assert.deepEqual(data,generate({}));
  const single=await post('simulate',{...data,algorithm:'RR'});
  assert.equal(single.rows.length,10);
  assert.deepEqual(single.wakeWait,{count:0,mean:null});
  const comparison=await post('compare',data);
  assert.equal(comparison.length,7);
  for(const row of comparison) assert.deepEqual(row.wakeWait,single.wakeWait);
  const result=await post('experiments',data);
  assert.equal(result.rr.length,20);
  assert.equal(result.loads.io.mlfq.length,3);
  const mixed=result.loads.mixed;
  assert.equal(mixed.processes.length,6);
  assert.equal(mixed.comparison.length,7);
  assert.deepEqual(await post('compare',{processes:mixed.processes,...mixed.params}),mixed.comparison);
  for(const row of mixed.comparison) assert.equal(row.wakeWait.count,33);
  await post('simulate',{processes,algorithm:'RR',quantum:0},400);
});
