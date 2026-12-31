import {normalizeOfficialBody as clean, normalizedSha256, challengeReason} from './official_source_contract.mjs';

export function ordinaryRows(html) {
  const result=new Map();
  const safe=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi,' ');
  if (!/\bn\s*[–—-]\s*ordinary passport/.test(clean(safe))) return result;
  const tables=[...safe.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .filter(m=>clean(m[1]).includes('visa regime by passport type'));
  if (tables.length!==1) return result;
  const rows=[...tables[0][1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(r=>[...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c=>clean(c[1])));
  if(rows[1]?.join(' ')!=='d s n') return result;
  for(const cells of rows.slice(2)){
    if(cells.length!==5 || !/^\d+\.?$/.test(cells[0])) continue;
    const [,name,,,rule]=cells;
    const match=rule.match(/^visa-free up to (\d{1,3}) days( within 180 days)?$/);
    result.set(name,result.has(name)||!match ? null :
      {status:'visa free',days:Number(match[1]),windowDays:match[2]?180:null});
  }
  return result;
}

export function sriLanka(text){
  if(!text.includes('ordinary passports') ||
     !text.includes('are required to obtain an electronic travel authorization (eta) prior to arrival in sri lanka'))return [];
  const section=text.match(/40 countries are eligible to obtain tourist visa \(eta\) free-of-charge for a period of 30 days\. (.*?) 2\. nationals of the above-mentioned countries/);
  if(!section)return [];
  const rows=[...section[1].matchAll(/(?:^| )(\d+)\. ([a-z ]+?)(?= \d+\.|$)/g)];
  if(new Set(rows.map(m=>m[2])).size!==40 || rows.length!==40 || new Set(rows.map(m=>m[1])).size!==40 ||
    rows.some(m=>Number(m[1])<1||Number(m[1])>40))return [];
  return rows.map(m=>m[2]);
}

export function laoList(html) {
  const safe=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi,' ');
  if(!clean(safe).includes("who can apply for lao evisa"))return new Set();
  const tables=[...safe.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map(t=>[...t[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c=>clean(c[1])))
    .filter(cells=>cells.includes('albania')&&cells.includes('andorra')&&cells.length>100);
  return new Set(tables.length===1 ? tables[0].filter(Boolean) : []);
}

export function checkQuotes(entry,page) {
  const state=page?.state??'unavailable';
  const base={id:entry.id,url:entry.source.url,validUntil:entry.validUntil??null,
    checkedAt:entry.source.checkedAt,sha256:page?.normalizedSha256??null};
  if(state!=='reachable')return {...base,state};
  if(page.finalUrl!==entry.source.url || challengeReason(page.normalizedText))
    return {...base,state:'inspect-response'};
  const missing=entry.quoteFragments.flatMap((s,i)=>page.normalizedText.includes(clean(s))?[]:[i]);
  return {...base,missing,state:missing.length?'quote-missing':'text-present'};
}

export function analyze(queue,manifest,pages,checkedAt){
  const names=new Map(manifest.destinations.map(d=>[d.iso2,clean(d.name)]));
  const usable=id=>pages.find(p=>p.id===id && p.trusted)?.fetched;
  const waivers=temporaryWaivers(usable('az-waivers')?.normalizedText??'',checkedAt.slice(0,10));
  const la=laoList(usable("la-evisa")?.html??"");
  const kz=ordinaryRows(usable('kz-ordinary')?.html??'');
  const lk=sriLanka(usable('lk-tourism')?.normalizedText??'');
  const aliases={US:'united states of america',TR:'turkey',AE:'uae',CZ:'czech republic',NL:'netherland',BH:'baharain',KR:'south korea'};
  const groups=new Map();
  for(const c of queue?.changes??[]){
    const dest=c.destination;
    if(!groups.has(dest))groups.set(dest,{destination:dest,count:0,signals:[],transitions:{},
      sources:pages.filter(p=>p.destinationIso2.includes(dest)).map(p=>p.id)});
    const g=groups.get(dest);
    g.count++;
    const transition=[c.before,c.after].map(r=>r?[r.status,r.days??''].join('/'): '-').join(' → ');
    g.transitions[transition]=(g.transitions[transition]??0)+1;
    const name=names.get(c.passport);
    const waiver=dest==='AZ'&&waivers.find(w=>w.passport===c.passport);
    if(waiver)g.signals.push({id:c.id,passport:c.passport,waiver,
      review:'Check number of previous entries and effective dates. Do not publish an unrestricted waiver.'});
    if(dest==='LA'&&la.has(name)){
      g.signals.push({id:c.id,passport:c.passport,listedForApplication:true,
        review:'Application eligibility alone cannot establish visa requirement, duration or alternatives'});
    }
    const signal=dest==='KZ'?kz.get(name):dest==='LK'&&lk.includes(aliases[c.passport]??name)?
      {status:'eta',days:30}:null;
    if(signal){
      const same=r=>r?.status===signal.status&&r.days===signal.days;
      g.signals.push({id:c.id,passport:c.passport,signal,
        matchesCurrent:same(c.before),matchesProposal:same(c.after),
        review:dest==='KZ'?'check separate QazETA and rolling window':'check exceptions, dates and entry count'});
    }
  }
  const sources=pages.map(({id,state,fetched,trusted})=>({id,state,trusted,url:fetched.requestedUrl??fetched.attempts?.[0]?.url??null,
    normalizedSha256:fetched.normalizedSha256??null}));
  return {checkedAt,waivers,queueId:queue?.queueId??null,automaticPublicationAllowed:false,
    sourceSetHash:normalizedSha256(JSON.stringify(sources)),sources,
    parsed:{LA:la.size,KZ:[...kz.values()].filter(Boolean).length,LK:lk.length},
    destinations:[...groups.values()].sort((a,b)=>b.count-a.count)};
}

// Temporary, capped entry entitlements must not become perpetual waivers.
export function temporaryWaivers(text,today){
  const sections=text.split('iv group a visa-free regime is being applied by the republic of azerbaijan for the ordinary passport holders');
  if(sections.length!==2)return [];
  const names={SA:'the kingdom of saudi arabia',OM:'the sultanate of oman',BH:'the kingdom of bahrain',
    KW:'the state of kuwait',JP:'japan',KR:'the republic of korea',BA:'bosnia and herzegovina',SG:'republic of singapore'};
  const body=sections[1].split('share this page')[0];
  const result=[];
  for(const [passport,name] of Object.entries(names)){
    const parts=body.split(' '+name+' from ');
    if(parts.length!==2)continue;
    const match=parts[1].match(/^([a-z]+ \d{1,2}, \d{4}) to ([a-z]+ \d{1,2}, \d{4}) (\d+) times and up to (\d+) days (?:per|on each) entry(?= \d+\. | *$)/);
    if(!match)continue;
    const dates=match.slice(1,3).map(s=>new Date(s+' UTC'));
    if(dates.some((d,i)=>!Number.isFinite(+d)||d.toLocaleDateString('en-US',{dateStyle:'long',timeZone:'UTC'}).toLowerCase()!==match[i+1]))continue;
    const [start,end]=dates.map(d=>d.toISOString().slice(0,10));
    if(end<=start || +match[3]<1 || +match[4]<1)continue;
    result.push({passport,start,end,entries:+match[3],days:+match[4],
      phase:today<start?'future':today>=end?'recheck':'in-window'});
  }
  return result;
}
