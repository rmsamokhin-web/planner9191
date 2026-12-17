import {collect} from './collect.mjs';
import assert from 'node:assert/strict';
let quota, patches=[], now=1700000000000;
const db={ref:path=>({
 get:async()=>({val:()=>({'7707083893':{}})}),
 transaction:async fn=>{quota=fn(quota);return {committed:true,snapshot:{val:()=>quota}}},
 child:()=>({set(){},update(p){patches.push(p)}})
})};
const args={db,manualOnly:false,key:'mock',clock:()=>now,fetchImpl:async url=>({status:200,json:async()=>({})}),
 decode:source=>({events:[{id:'one',text:'demo'}],more:source==='fedresurs'})};
assert.equal(await collect(args),2);
assert.equal(await collect(args),0);
assert.equal(patches[0].fedresurs.status,'partial');
assert.equal(patches[1]['bankruptcy-messages'].status,'received');
now+=86400000;
await collect(args);
assert.deepEqual(Object.keys(patches[0]),Object.keys(patches[2]));
now+=86400000;
await collect({...args,decode:()=>({})});
assert.equal(patches[4].fedresurs.status,'error');
