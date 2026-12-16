import { createHash } from 'node:crypto';
import { runDaily } from './queue.mjs';

// db is a restricted Firebase REST adapter. The browser never runs this module.
// decode must validate the provider's JSON and return {events:[{id,text}],more:boolean}.
// No provider payload, key, or URL is written to client-visible paths.
export async function collect({db,key,decode,fetchImpl=fetch,clock=Date.now}){
  if (!key || typeof decode !== 'function') throw Error('Missing Checko configuration');
  const inns=Object.keys((await db.ref('watchlist').get()).val() || {});
  let invalid=false;
  const reports=db.ref('watchReports');
  async function requestOne({inn,source}){
    await new Promise(resolve=>setTimeout(resolve,80));
    const url=new URL('https://api.checko.ru/v2/'+source);
    url.searchParams.set('inn',inn);
    url.searchParams.set('key',key);
    const res=await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
    if(res.status!==200)return {status:res.status};
    let parsed;
    try{parsed=decode(source,await res.json(),inn)}
    catch{invalid=true;return {status:422}}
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
    if(invalid||[400,404,405].includes(code))throw Error('Check provider contract');
  }
  const count=await runDaily({quotaRef:db.ref('watchQuota'),inns,requestOne,save,clock});
  if(count)await reports.child('lastRun').set(clock());
  return count;
}
