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
