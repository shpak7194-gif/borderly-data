import fs from 'node:fs';
import {normalizeOfficialBody as clean,normalizedSha256 as hash,challengeReason} from './official_source_contract.mjs';
import {evidenceQuoteSha256} from './official_evidence_contract.mjs';

const checkedAt='2026-12-31';
const base='https://www.gov.me/en/diplomatic-missions/embassies-and-consulates-of-montenegro/';
const authority='Ministry of Foreign Affairs of Montenegro';
const reference='https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A52026SC0694';
const profiles=[
  ['31','azerbaijan','Citizens of the Republic of Azerbaijan need a visa to enter, transit through the territory, and stay in Montenegro.',
   '2d2f42ce441ea097eba7137a652cce70d01546b7abc26f3be47f5485ce41142e'],
  ['48','bahrain','Citizens of the Kingdom of Bahrain are required to obtain a visa to enter and stay in the territory of Montenegro.',
   '05bbf8a0343130b6f08f6d92218cab9c5035f91643905d61d74d71e661066dfb'],
  ['634','qatar','Citizens of the Qatar are required to obtain a visa to enter and stay in the territory of Montenegro.',
   '1c138ed5647980fb6d1d7863aff87b62a3f0ef4b8bf6186b2d30882ec2fc3e38']
];

export function assess({text,expected,quote,today,current,exists,id}){
  if(!text||challengeReason(text)||hash(text)!==expected||
    !text.includes('visa regime '+clean(quote))||!text.includes('valid schengen visa')||
    !text.includes('up to 30 days')||!text.includes('vfs global'))return 'source-review';
  if(exists)return current?.officialPolicyId===id&&current.status==='visa required'?'retained':'baseline-review';
  if(today<checkedAt||today>'2027-01-30')return 'date-review';
  if(current?.status!=='visa free'||current.days!==90||Object.keys(current).length!==2)return 'baseline-review';
  return 'activate';
}

export async function activateMissions(download,today){
  const read=f=>JSON.parse(fs.readFileSync(f));
  const save=(f,x)=>fs.writeFileSync(f,JSON.stringify(x,null,2)+'\n');
  const pf='official_rule_policies.json',ef='official_rule_evidence.json';
  const p=read(pf),e=read(ef),db=read('visa_requirements.json');
  const reports=[];
  for(const [passport,slug,quote,expected] of profiles){
    const url=base+slug,id='me-tourism-'+slug;
    let text='';
    try{text=clean(await download(url));}catch{ /* review on failure */ }
    const current=db.passports[passport]['499'];
    const exists=p.policies.some(policy=>policy.id===id);
    const state=assess({text,expected,quote,today,current,exists,id});
    reports.push({id,url,state,expected,observed:text?hash(text):null});
    console.log('Mission check:',id,state);
    if(state!=='activate')continue;
    const pair={passportNumerics:[passport],destinationNumeric:'499',rule:{status:'visa required'}};
    const note='Ordinary passport, short-stay tourism. Check exceptions for eligible visas or residence permits, including Schengen, US, UK and Ireland. Maximum 30 days or shorter remaining validity. Confirm document eligibility with Montenegro MFA.';
    p.policies.push({id,label:'Montenegro tourist visa — '+slug,...pair,source:authority,sourceUrl:url,
      verifiedAt:checkedAt,pageMarkers:['Visa regime',slug],activePatterns:[clean(quote)],releasePatterns:[],note});
    e.entries.push({id:id+'-evidence',policyId:id,verificationStatus:'verified',...pair,
      source:{authority,publisherType:'destination-foreign-ministry',tier:1,url,language:'en',checkedAt,
        collectionMethod:'structured-official-page'},
      quoteFragments:[quote],quoteSha256:evidenceQuoteSha256([quote]),requiredEvidenceTermGroups:[[slug],['visa to enter']],
      supportingSources:[reference,'https://www.gov.me/en/article/visas-and-visa-regime'],
      classification:{freedomOfMovement:false,preTravelAction:'in-person-visa',issuedAt:'before-travel',
        inPersonStepRequired:true,rationale:'Country-specific MFA notice requires a visa and identifies a VFS centre. EU 2026 report confirms withdrawal of the former waiver. '+note}});
  }
  save('mission_checks.json',reports);
  if(reports.some(r=>r.state==='activate')){save(pf,p);save(ef,e);}
}
