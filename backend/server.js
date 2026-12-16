'use strict';
const http=require('node:http');
const {simulate,policies,integer}=require('./scheduler');

function generate({count=10,seed=42,arrival=[0,10],service=[1,10],distribution='uniform'}) {
  integer(count,1,100,'count');
  integer(seed,0,4294967295,'seed');
  if(!['uniform','triangular'].includes(distribution)) throw new RangeError('分布名称错误');
  function random() {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return seed/4294967296;
  }
  function draw([min,max],floor) {
    integer(min,floor,10000,'min');
    integer(max,min,10000,'max');
    const u=distribution==='uniform'?random():(random()+random())/2;
    return min+Math.floor(u*(max-min+1));
  }
  return {processes:Array.from({length:count},(_,i)=>({
    pid:'P'+(i+1),arrival:draw(arrival,0),service:draw(service,1),priority:draw([1,5],1)
  }))};
}
function compare(input, includeWake=true) {
  return Object.keys(policies).map(algorithm=>{
    const {averages,wakeWait}=simulate({...input,algorithm},false);
    return includeWake ? {algorithm,...averages,wakeWait} : {algorithm,...averages};
  });
}
// Keep this benchmark independent of the editable workload so results are reproducible.
function mixedLoad({quantum=2,levels=[1,2,4],boost=20,switchCost=0}) {
  const processes=Array.from({length:6},(_,i)=>({
    pid:'P'+(i+1),arrival:0,service:i<3?80:12,priority:0,
    ioEvery:i<3?0:1,ioDuration:i<3?0:3
  }));
  const params={quantum,levels,boost,switchCost};
  return {processes,params,comparison:compare({processes,...params})};
}
function experiments(input) {
  const baseline=compare({...input,switchCost:0},false);
  const switching=compare({...input,switchCost:0.5},false);
  const rr=Array.from({length:20},(_,i)=>({quantum:i+1,
    ...simulate({...input,algorithm:'RR',quantum:i+1,switchCost:0},false).averages}));
  const loads={};
  for(const [name,ioEvery,ioDuration] of [['cpu',0,0],['io',2,3]]) {
    const processes=input.processes.map(p=>({...p,ioEvery,ioDuration}));
    const opts={...input,processes,switchCost:0};
    loads[name]={comparison:compare(opts,false),mlfq:[[1,2,4],[2,4,8],[1,2,4,8]].map(levels=>({
      levels,...simulate({...opts,algorithm:'MLFQ',levels},false).averages
    }))};
  }
  loads.mixed=mixedLoad(input);
  return {baseline,switching,rr,loads};
}
const routes=new Map([
  ['/api/generate',generate],['/api/simulate',data=>simulate(data)],
  ['/api/compare',compare],['/api/experiments',experiments]
]);
function createServer() {
  return http.createServer(async(req,res)=>{
    const origin=req.headers.origin;
    if(origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
      res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
    res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    function reply(status,data) {
      res.writeHead(status);
      res.end(JSON.stringify(data));
    }
    if(req.method==='OPTIONS') return reply(204);
    if(req.method!=='POST'||!routes.has(req.url)) return reply(404,{error:'接口不存在'});
    try {
      let body='';
      req.setEncoding('utf8');
      for await(const part of req) {
        body+=part;
        if(body.length>65536) return reply(413,{error:'请求过大'});
      }
      const data=JSON.parse(body);
      if(!data || typeof data!=='object' || Array.isArray(data)) throw new TypeError();
      reply(200,routes.get(req.url)(data));
    } catch(err) {
      reply(400,{error:err instanceof RangeError?err.message:'请检查 JSON 和字段类型'});
    }
  });
}
if(require.main===module) createServer().listen(8787,'127.0.0.1',()=>console.log('http://127.0.0.1:8787'));
module.exports={createServer,generate,experiments};
