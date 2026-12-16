import { createHash } from 'node:crypto';
import { runDaily } from './queue.mjs';

// db is a restricted Firebase REST adapter. The browser never runs this module.
// decode must validate the provider's JSON and return {events:[{id,text}],more:boolean}.
// No provider payload, key, or URL is written to client-visible paths.
export async function collect({db,key,decode,fetchImpl=fetch,clock=Date.now,manualOnly=(process.env.MANUAL_ONLY==="true"||process.env.GITHUB_EVENT_NAME==="workflow_dispatch")}){
  if (!key || typeof decode !== 'function') throw Error('Missing Checko configuration');
  const list=(await db.ref('watchlist').get()).val() || {};
  const inns=Object.keys(list);
  const requests=Object.fromEntries(inns.map(inn=>[inn,list[inn]?.refreshAt]));
  if(manualOnly&&!Object.values(requests).some(Number.isSafeInteger))return 0;
  let failed=false;
  const log=(...args)=>{if(process.env.CHECKO_API_KEY)console.log(...args)};
  const reports=db.ref('watchReports');
  async function requestOne({inn,source}){
    await new Promise(resolve=>setTimeout(resolve,80));
    const url=new URL('https://api.checko.ru/v2/'+source);
    url.searchParams.set('inn',inn);
    url.searchParams.set('key',key);
    const res=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
    if(res.status!==200)return {status:res.status};
    let parsed;
    let body;
    try{body=await res.json();parsed=decode(source,body,inn)}
    catch{
      const d=body?.data;
      log(source,'format',body?.meta?.status==='ok',Array.isArray(d),Array.isArray(d?.Записи),typeof d?.ЗапВсего,typeof d?.СтрТекущ);
      return {status:422}
    }
    if(typeof parsed.more!=='boolean'||!Array.isArray(parsed.events)||
      parsed.events.some(e=>!e.id||typeof e.text!=='string'||!e.text.trim()))throw Error('Invalid response');
    return {status:200,data:parsed.events,more:parsed.more};
  }
  async function save({inn,source,at,status,code,data=[]}){
    const patch={[source]:{at,status}};
    for(const event of data){
      const id=createHash('sha256').update(source+':'+event.id).digest('hex');
      patch['events/'+id]={source,text:event.text.slice(0,2000)};
    }
    await reports.child(inn).update(patch);
    log(source,status,code??(status==='error'?'network':200));
    if(status==='error')failed=true;
  }
  // Publish only reservation timestamps, never credentials or Checko payloads.
  const quotaRef={async transaction(fn){
    const result=await db.ref('watchQuota').transaction(fn);
    if(!result.committed)return result;
    const {history={},selected=[]}=result.snapshot.val();
    const now=clock();
    const times=Object.values(history).filter(t=>now-t<86400000);
    const started={};
    for(const inn of inns){
      if(requests[inn]&&history[inn]>=requests[inn])started[inn]=history[inn];
    }
    const blocked=inns.some(inn=>requests[inn]&&requests[inn]<=now&&!started[inn]);
    if(selected.length||blocked){
      const summary={at:now,started,freeAt:times.length>=50?Math.min(...times)+86400000:0};
      try{await reports.child('dispatch').set(summary)}
      catch{log('Could not update queue status')}
    }
    return result;
  }};
  const count=await runDaily({quotaRef,inns,requests,manualOnly,requestOne,save,clock});
  if(count)await reports.child('lastRun').set(clock());
  if(failed)log('::warning::Incomplete provider checks. Review planner statuses.');
  return count;
}
