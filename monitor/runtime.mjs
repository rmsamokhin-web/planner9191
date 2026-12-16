import {collect} from './collect.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

export function decode(source,body){
  const d=body?.data;
  if(body?.meta?.status!=='ok'||!Array.isArray(d?.Записи)||
    !Number.isInteger(d.ЗапВсего)||d.ЗапВсего<d.Записи.length||
    (d.ЗапВсего>0&&(!d.Записи.length||d.СтрТекущ!==1)))
    throw Error('Unexpected Checko format');
  const label=source==='fedresurs'?'Федресурс':'ЕФРСБ';
  const events=d.Записи.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid row');
    const fields=Object.entries(row).filter(([,v])=>typeof v==='string'||typeof v==='number');
    const text=fields.map(([k,v])=>k+' — '+v).join(' · ');
    if(!text)throw Error('Empty row');
    const id=row.НомерСообщ||row.НомерСообщения||row.СообщНомер||row.ГРНСообщения||
      createHash('sha256').update(JSON.stringify(row)).digest('hex');
    return {id:String(id),text:label+' · '+text};
  });
  return {events,more:d.ЗапВсего>events.length||d.СтрВсего>1};
}

export async function connect(env,request=fetch){
  const key=readFileSync(new URL('../index.html',import.meta.url),'utf8').match(/const webKey = '([\w-]+)'/)?.[1];
  if(!key||!env.MONITOR_EMAIL||!env.MONITOR_PASSWORD||!env.CHECKO_API_KEY)throw Error('config');
  const login=await request('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+key,{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(15000),
    body:JSON.stringify({email:env.MONITOR_EMAIL,password:env.MONITOR_PASSWORD,returnSecureToken:true})
  });
  if(!login.ok)throw Error('login');
  const {idToken,localId}=await login.json();
  const rules=JSON.parse(readFileSync(new URL('../database.rules.json',import.meta.url),'utf8')).rules;
  if(!idToken||!localId||rules.watchQuota?.['.write']!=="auth != null && auth.uid === '"+localId+"'")throw Error('uid');
  function ref(path){
    async function send(method,body,headers={}){
      const url=new URL('https://task-manager-36512-default-rtdb.europe-west1.firebasedatabase.app/'+path+'.json');
      url.searchParams.set('auth',idToken);
      const res=await request(url,{method,headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!res.ok)throw Error('database');
      return res;
    }
    return {
      child:name=>ref(path+'/'+name),
      get:async()=>{const v=await (await send('GET')).json();return {val:()=>v}},
      set:v=>send('PUT',v),
      update:v=>send('PATCH',v),
      async transaction(fn){
        const res=await send('GET',undefined,{'X-Firebase-ETag':'true'});
        const etag=res.headers.get('etag');
        if(!etag)throw Error('etag');
        const next=fn(await res.json());
        if(next.selected.length)await send('PUT',next,{'if-match':etag});
        return {committed:true,snapshot:{val:()=>next}};
      }
    };
  }
  return {ref};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const db=await connect(process.env);
    const count=await collect({db,key:process.env.CHECKO_API_KEY,decode});
    console.log(count?'Queue processed':'No checks due');
  }catch(e){
    const labels={config:'Missing configuration',login:'Firebase login failed',uid:'Check worker UID',database:'Check Firebase rules or transaction',etag:'No ETag'};
    console.error(Object.hasOwn(labels,e.message)?labels[e.message]:'Check failed. Inspect planner statuses.');
    process.exitCode=1;
  }
}
