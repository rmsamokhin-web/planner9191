// Server only. Pass a Firebase Admin Database reference inaccessible to clients.
// Run once daily, with a single Checko key dedicated to the planner.
// Each adapter invocation must make ONE request, no retries, redirects or pagination.
const sources = ['fedresurs', 'bankruptcy-messages'];
const day = 86400000;
const limit = 100;

export function reserve(state, inns, now, requests={}, manualOnly=false) {
  const history = state?.history ?? {};
  const recent = Object.values(history).filter(t => now - t < day);
  const slots = Math.max(0, Math.floor(limit / sources.length) - recent.length);
  const pending=inn=>Number.isSafeInteger(requests[inn]) && requests[inn] > (history[inn]??0) && requests[inn]<=now;
  const candidates = [...new Set(inns)].filter(inn =>
    typeof inn === 'string' && /^(?:\d{10}|\d{12})$/.test(inn) &&
    (pending(inn) || (!manualOnly && (history[inn] == null || now - history[inn] >= day)))
  ).sort((a,b) => Number(pending(b))-Number(pending(a)) || (pending(a)?requests[a]-requests[b]:0) || (history[a] ?? 0) - (history[b] ?? 0) || a.localeCompare(b));
  const selected = candidates.slice(0, slots);
  const active = new Set(inns);
  const next = Object.fromEntries(Object.entries(history).filter(([inn,t]) =>
    active.has(inn) || now - t < day));
  for (const inn of selected) {
    // A repeat check must not erase the previous two calls from the rolling budget.
    if (history[inn]!=null && now-history[inn]<day) next['prior_'+inn+'_'+history[inn]]=history[inn];
    next[inn] = now;
  }
  return {history: next, selected};
}

export async function runDaily({quotaRef, inns, requests={}, manualOnly=false, requestOne, save, clock = Date.now}) {
  const now = clock();
  // Reserve before doing I/O. Failed attempts and interrupted runs consume quota.
  const result = await quotaRef.transaction(state => reserve(state, inns, now, requests, manualOnly));
  if (!result.committed) throw Error('Quota reservation failed');
  const batch = result.snapshot.val()?.selected ?? [];
  let attempts = 0;
  for (const inn of batch) {
    for (const source of sources) {
      if (clock() - now >= 600000) throw Error('Run expired');
      let response;
      attempts++;
      try {
        response = await requestOne({inn, source});
      } catch {
        await save({inn, source, at:clock(), status:'error'});
        continue;
      }
      const code = response?.status;
      if (code !== 200 || !response.data) {
        await save({inn, source, at:clock(), status:'error', code:code ?? 0});
        if ([401,402,403,429].includes(code)) throw Error('Checko suspended: '+code);
      } else {
        await save({inn, source, at:clock(), status:response.more ? 'partial' : 'received', data:response.data});
      }
    }
  }
  return attempts;
}
