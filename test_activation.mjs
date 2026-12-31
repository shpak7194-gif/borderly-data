import assert from 'node:assert/strict';
import {decide,verifyPages} from './approved_rules.mjs';
import fs from 'node:fs';
const current={status:'e-visa'};
const day='2026-12-30';
assert.equal(decide(day,current,false,true),'activate');
assert.equal(decide(day,current,false,false),'source-review');
assert.equal(decide(day,{...current,sourceType:'official'},false,true),'baseline-review');
assert.equal(decide('2027-01-30',current,false,true),'review-date');
assert.equal(decide('2027-07-01',current,false,true),'transition-review');
assert.equal(verifyPages(['<html>visa-free up to 60 days</html>','captcha']),false);
const db=JSON.parse(fs.readFileSync('visa_requirements.json'));
const rule=db.passports['214']['398'];
if(rule.officialPolicyId==='kz-do-ordinary-tourism'){
  assert.equal(decide(day,rule,true,true),'retained');
  assert.equal(rule.status,'visa free');
  assert.equal(rule.days,60);
  assert.match(rule.note,/tourism only/);
}
console.log('Reviewed rule activation and transition tests passed.');

import {assess} from './mission_rules.mjs';
import {normalizedSha256} from './official_source_contract.mjs';
const example='visa regime example valid schengen visa up to 30 days vfs global';
const candidate={text:example,expected:normalizedSha256(example),quote:'Example',today:'2026-12-31',
  current:{status:'visa free',days:90},exists:false,id:'example'};
assert.equal(assess(candidate),'activate');
assert.equal(assess({...candidate,text:example+' revoked'}),'source-review');
assert.equal(assess({...candidate,current:{...candidate.current,sourceType:'official'}}),'baseline-review');
assert.equal(assess({...candidate,today:'2027-01-31'}),'date-review');
assert.equal(assess({...candidate,exists:true,current:{officialPolicyId:'example',status:'visa required'}}),'retained');
for(const [passport,slug] of [['31','azerbaijan'],['48','bahrain'],['634','qatar']]){
  const value=db.passports[passport]['499'];
  if(value.officialPolicyId!=='me-tourism-'+slug)continue;
  assert.equal(value.status,'visa required');
  assert.equal(value.days,undefined);
  assert.match(value.note,/residence permits/);
  assert(value.sourceUrl.endsWith('/'+slug));
}
