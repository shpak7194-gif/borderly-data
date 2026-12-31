import fs from 'node:fs';
import {normalizeOfficialBody as normalize,normalizedSha256 as hash,challengeReason} from './official_source_contract.mjs';
import {ordinaryRows} from './queue_analysis.mjs';
import {evidenceQuoteSha256} from './official_evidence_contract.mjs';

export const links=['https://www.gov.kz/org/mfa/press/article/details/6764?directionid=96&lang=en','https://www.gov.kz/org/mfa-athens/activities/77514?lang=ru&parentId=5551'];
const expected=['70cbd47b9c4f426ce210269b8e4b2d8e20d6f6c7ce126b480e95615c382c08c7',
 '2689a5c941f5d682f577b22fbe1478df41ecd0e5224882b59dbecd44a63e51fa'];
const id='kz-do-ordinary-tourism';
const checked='2026-12-30';
const fragments=['N – ordinary passport','Dominican Republic','visa-free up to 60 days'];
export function verifyPages(raw){
  const texts=raw.map(html=>normalize(html).replace(/number of views : [0-9 ]+/,'views '));
  if(texts.length!==2 || texts.some((s,i)=>challengeReason(s)||hash(s)!==expected[i]))return false;
  const row=ordinaryRows(raw[0]).get('dominican republic');
  return row?.status==='visa free' && row.days===60 && row.windowDays===null &&
    fragments.every(f=>texts[0].includes(normalize(f))) &&
    texts[1].includes('30 июня 2027 года отсутствие разрешения не влечет отказа');
}
async function download(url){
  for(let i=0;i<2;i++){
    try {
      const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!r.ok||r.url!==url||!r.headers.get('content-type')?.includes('text/html'))throw Error('response');
      const body=await r.text();
      if(body.length>2000000)throw Error('size');
      return body;
    } catch(error){
      if(i)throw error;
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
  }
}

export function decide(today,current,exists,verified){
  if(today>='2027-07-01')return 'transition-review';
  if(!verified)return 'source-review';
  if(exists)return current?.officialPolicyId===id?'retained':'baseline-review';
  if(today<checked||today>'2027-01-29')return 'review-date';
  return current?.status==='e-visa'&&Object.keys(current).length===1?'activate':'baseline-review';
}

// This is an allowlist of reviewed outcomes. Never copy a status from a feed.
export async function activate(){
  await (await import('./mission_rules.mjs')).activateMissions(download,new Date().toISOString().slice(0,10));
  const read=f=>JSON.parse(fs.readFileSync(f));
  const pf='official_rule_policies.json',ef='official_rule_evidence.json';
  const p=read(pf),e=read(ef);
  const current=read('visa_requirements.json').passports['214']['398'];
  const today=new Date().toISOString().slice(0,10);
  let verified=false;
  try {verified=verifyPages(await Promise.all(links.map(download)));}
  catch {console.warn('Official pages unavailable. Keeping existing rules.');}
  const state=decide(today,current,p.policies.some(x=>x.id===id),verified);
  const save=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
  save('activation.json',{id,state,today,links,expected,verified,reviewBy:'2027-06-30'});
  console.log('Official activation:',id,state);
  if(state!=='activate')return;
  const source='Ministry of Foreign Affairs of Kazakhstan';
  const pair={passportNumerics:['214'],destinationNumeric:'398',rule:{status:'visa free',days:60}};
  p.policies.push({id,label:'Dominican Republic to Kazakhstan — tourism only',...pair,
    source,sourceUrl:links[0],verifiedAt:checked,pageMarkers:['Dominican Republic','ordinary passport'],
    activePatterns:['visa-free up to 60 days'],releasePatterns:[],
    note:'Ordinary passport, tourism only. Check QazETA separately. Until 30 June 2027 lack of authorization alone does not justify refusal. From 1 July 2027 mandatory for covered travellers. '+links[1]});
  e.entries.push({id:id+'-evidence',policyId:id,verificationStatus:'verified',...pair,
    source:{authority:source,publisherType:'destination-foreign-ministry',tier:1,url:links[0],language:'en',
      checkedAt:checked,contentDate:'2026-08-21',collectionMethod:'structured-official-page'},
    quoteFragments:fragments,quoteSha256:evidenceQuoteSha256(fragments),
    requiredEvidenceTermGroups:[['ordinary passport'],['dominican republic'],['60 days']],
    supportingSources:[links[1],'https://adilet.zan.kz/rus/docs/P2300000023'],
    classification:{freedomOfMovement:false,preTravelAction:'none',issuedAt:'none',inPersonStepRequired:false,
      rationale:'Column N and the bilateral tourism agreement confirm 60 days. QazETA transitional notice checked separately.'}});
  save(pf,p);save(ef,e);
}
