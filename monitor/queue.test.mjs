import {reserve, runDaily} from './queue.mjs';
import assert from 'node:assert/strict';
const day=86400000, base=1700000000000;
const list=n=>Array.from({length:n},(_,i)=>String(1000000000+i));
for(const n of [1,49,50,51,75,100,101,150,1000]){
  let state;
  const ids=list(n), covered=new Set();
  for(let d=0;d<Math.ceil(n/50);d++){
    const now=base+d*day;
    state=reserve(state,[...ids,...ids,'invalid'],now);
    assert.equal(state.selected.length,Math.min(n,50));
    state.selected.forEach(id=>covered.add(id));
    assert.deepEqual(reserve(state,ids,now+day-1).selected,[]);
  }
  assert.equal(covered.size,n);
}
let current, calls=0;
const quotaRef={transaction:async fn=>{
  const saved=current=fn(current);
  return {committed:true,snapshot:{val:()=>saved}};
}};
const opts={quotaRef,inns:list(100),clock:()=>base,requestOne:async()=>{calls++;throw Error()},save:async e=>assert.equal(e.status,'error')};
await Promise.all([runDaily(opts),runDaily(opts)]);
assert.equal(calls,100);
assert.equal(await runDaily({...opts,inns:['123456789012']}),0);
await assert.rejects(runDaily({...opts,clock:()=>base+day,requestOne:async()=>({status:429})}),/429/);
console.log('Queue tests passed');

// Manual checks only touch the requested INN and count repeated checks against quota.
{
  const ids=list(60), id=ids[1], time=base+50000;
  let state=reserve(null,ids.slice(0,49),base);
  const req={[id]:time-1};
  state=reserve(state,ids,time,req,true);
  assert.deepEqual(state.selected,[id]);
  assert.equal(Object.keys(state.history).length,50);
  assert.deepEqual(reserve(state,ids,time+1,{[ids[55]]:time},true).selected,[]);
  assert.deepEqual(reserve(state,ids,base+day,req,true).selected,[]);
  assert.deepEqual(reserve(state,ids,base+day,{[ids[55]]:time},true).selected,[ids[55]]);
  assert.deepEqual(reserve(null,ids,time,{},true).selected,[]);
  let repeat=null;
  for(let i=1;i<=53;i++){
    repeat=reserve(repeat,ids,time+i,{[id]:time+i},true);
    assert.deepEqual(repeat.selected,i<=50?[id]:[]);
  }
}
