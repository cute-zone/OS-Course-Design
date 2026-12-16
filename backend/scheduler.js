'use strict';
const assert = (ok, msg) => { if (!ok) throw new RangeError(msg); };
function integer(x, min, max, name) {
  assert(Number.isInteger(x) && x >= min && x <= max, name+' 超出整数范围 '+min+'..'+max);
  return x;
}
function model(input) {
  assert(Array.isArray(input) && input.length && input.length <= 100, '进程数应为 1–100');
  const seen = new Set();
  return input.map(({pid, arrival, service, priority=0, ioEvery=0, ioDuration=0}, index)=>{
    assert(typeof pid==='string' && pid.trim() && pid.length<=32 && !seen.has(pid),'PID 应非空且唯一');
    seen.add(pid);
    integer(arrival,0,10000,'arrival');
    integer(service,1,10000,'service');
    integer(priority,0,999,'priority');
    integer(ioEvery,0,10000,'ioEvery');
    integer(ioDuration,0,10000,'ioDuration');
    assert(!!ioEvery===!!ioDuration,'I/O 参数需同时启用');
    return {pid,arrival,service,priority,ioEvery,ioDuration,index,
      state:'new',wake:2*arrival,pendingWake:null,ran:0,left:2*service,wait:0,first:null,end:null,level:0,used:0};
  });
}

// One internal tick is half a time unit. Queue order breaks ties.
const policies = {
  MLFQ: {
    before:(a,b)=>a.level<b.level, preempt:(a,b)=>a.level<b.level,
    expired:(p,q,levels)=>p.used>=2*levels[p.level],
    demote:(p,levels)=>{p.level=Math.min(p.level+1,levels.length-1);},
    boost:true
  },
  HRRN: {before:(a,b)=>a.wait*b.service>b.wait*a.service},
  PRIORITY: {before:(a,b)=>a.priority<b.priority},
  RR: {expired:(p,q)=>p.used>=2*q},
  SRTN: {before:(a,b)=>a.left<b.left, preempt:(a,b)=>a.left<b.left},
  SJF: {before:(a,b)=>a.service<b.service},
  FCFS: {},
};
function simulate({processes, algorithm, quantum=2, switchCost=0, levels=[1,2,4], boost=20}, trace=true) {
  const jobs=model(processes);
  assert(Object.hasOwn(policies, algorithm),'未知算法');
  integer(quantum,1,10000,'quantum');
  integer(switchCost*2,0,20,'切换开销 tick');
  assert(typeof switchCost==='number','switchCost 需为数字');
  assert(Array.isArray(levels) && levels.length>=2 && levels.length<=8,'队列层数应为 2–8');
  levels.forEach((n,i)=>integer(n,i?levels[i-1]+1:1,10000,'levels'));
  integer(boost,1,10000,'boost');
  const policy=policies[algorithm];
  const ready=[], timeline=[], events=[];
  let t=0, running=null, previous=null, done=0, cost=0;
  let wakeCount=0, wakeTicks=0;
  function enqueue(p, reason) {
    if(reason==='wake') p.pendingWake=t;
    p.state='ready';
    ready.push(p);
    if(trace) events.push({time:t/2,pid:p.pid,reason,level:p.level});
  }
  function segment(kind,p) {
    if(!trace) return;
    const last=timeline.at(-1);
    if(last && last.kind===kind && last.pid===p?.pid && last.level===p?.level) last.end=(t+1)/2;
    else timeline.push({kind,pid:p?.pid,level:p?.level,start:t/2,end:(t+1)/2});
  }
  while(done<jobs.length) {
    assert(t<100000,'模拟时长超过 50000，请缩小负载');
    for(const p of jobs) if(p.wake===t) enqueue(p,p.state==='new'?'arrival':'wake');
    if(running && policy.expired?.(running,quantum,levels)) {
      policy.demote?.(running,levels);
      running.used=0;
      enqueue(running,'expiry');
      running=null;
    }
    if(policy.boost && t && t%(2*boost)===0) {
      for(const p of jobs) { p.level=0; p.used=0; }
      if(running) enqueue(running,'boost');
      running=null;
      if(trace) events.push({time:t/2,reason:'resetLevels'});
    }
    if(running && ready.some(p=>policy.preempt?.(p,running))) {
      enqueue(running,'preempt');
      running=null;
    }
    if(!running && !cost && ready.length) {
      const best=ready.reduce((a,b)=>policy.before?.(b,a)?b:a);
      if(previous && previous!==best && switchCost) {
        cost=switchCost*2;
        previous=null; // Re-select after switching, including new arrivals.
      } else {
        running=ready.splice(ready.indexOf(best),1)[0];
        running.state='running';
        running.first??=t;
        // Count only the first actual dispatch after each wake, including switch time.
        if(running.pendingWake!==null) {
          wakeTicks+=t-running.pendingWake;
          wakeCount++;
          running.pendingWake=null;
        }
        if(trace) events.push({time:t/2,pid:running.pid,reason:'dispatch',level:running.level});
      }
    }
    for(const p of ready) p.wait++;
    segment(cost?'switch':running?'run':'idle',running);
    t++;
    if(cost) {cost--; continue;}
    previous=running;
    if(!running) continue;
    running.ran++; running.used++; running.left--;
    if(!running.left) {
      running.end=t; running.state='done'; done++;
      if(trace) events.push({time:t/2,pid:running.pid,reason:'complete'});
      running=null;
    } else if(running.ioEvery && running.ran%(2*running.ioEvery)===0) {
      if(policy.expired?.(running,quantum,levels)) policy.demote?.(running,levels);
      running.state='blocked'; running.wake=t+2*running.ioDuration; running.used=0;
      if(trace) events.push({time:t/2,pid:running.pid,reason:'block',until:running.wake/2});
      running=null;
    }
  }
  const rows=jobs.map(p=>{
    const turnaround=p.end/2-p.arrival;
    return {pid:p.pid,first:p.first/2,completion:p.end/2,turnaround,weighted:turnaround/p.service,
      waiting:p.wait/2,response:p.first/2-p.arrival};
  });
  const averages={};
  for(const key of ['turnaround','weighted','waiting','response'])
    averages[key]=rows.reduce((s,p)=>s+p[key],0)/rows.length;
  const wakeWait={count:wakeCount,mean:wakeCount?wakeTicks/(2*wakeCount):null};
  return {algorithm,rows,averages,timeline,events,wakeWait};
}
module.exports={simulate,model,policies,integer};
