import fs from 'node:fs';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {sha256} from './release_contract.mjs';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'daily-'));
const root=process.cwd();
try {
  fs.cpSync(root,tmp,{recursive:true,filter:f=>path.basename(f)!=='.git'});
  process.chdir(tmp);
  const read=file=>JSON.parse(fs.readFileSync(file));
  const hash=file=>sha256(fs.readFileSync(file,'utf8'));
  for (const file of ["official_rule_evidence.json","official_rule_policies.json"])
    fs.copyFileSync("fixtures/"+file,file);
  const v=read('fixtures/v17.json');
  fs.copyFileSync('fixtures/v17.json','version.json');
  fs.copyFileSync(v.database,'visa_requirements.json');
  fs.rmSync('releases/visa_requirements_v18.json',{force:true});
  const pin=v.sourceSnapshots['passport-index-data'];
  fs.copyFileSync(pin.file,'passport_index_source.json');
  const source=read(pin.file);
  let n=0;
  for(const row of Object.values(source)) for(const rule of Object.values(row)){
    if (++n>3500) break;
    rule.status=rule.status==='visa required'?'e-visa':'visa required';
    delete rule.days;
  }
  fs.writeFileSync('mass.json',JSON.stringify(source));
  function run(file,mode){
    const r=spawnSync(process.execPath,['daily.mjs'],{encoding:'utf8',
      env:{...process.env,BORDERLY_TODAY:'2026-12-30',UPSTREAM_FILE:file}});
    if(!mode){
      assert.notEqual(r.status,0);
      assert(!fs.existsSync('daily_status.json'));
      return;
    }
    assert.equal(r.status,0,r.stderr);
    const status=read('daily_status.json');
    assert.equal(status.mode,mode);
    assert.equal(hash(v.database),v.databaseSha256);
    assert.equal(hash(pin.file),pin.sha256);
    return status;
  }
  const first=run('mass.json','quarantine');
  assert.equal(first.result,'updated');
  const after=read('version.json');
  assert.equal(read('pending_review.json').baseline,after.databaseSha256);
  assert.equal(fs.readFileSync('update_result.txt','utf8').trim(),'updated');
  assert.equal(after.version,18);
  assert.equal(hash(after.database),after.databaseSha256);
  assert.equal(hash('visa_requirements.json'),after.databaseSha256);
  assert.deepEqual(after.sourceSnapshots,v.sourceSnapshots);
  for(const id of ['112','156','643','682','792'])
    assert.equal(read(after.database).passports[id]['499'].officialPolicyId,'me-visa-regime-november-2026');
  console.log('Replay v17 -> v18',after.databaseSha256);
  assert.equal(run('mass.json','quarantine').result,'no_changes');
  const q=read('pending_review.json');
  assert(q.reasons.length && q.changes.length>2500);
  assert.equal(new Set(Object.values(q.groups).flat()).size,q.changes.length);
  assert.equal(hash('blocked_source.json'),q.sourceSnapshot.sha256);
  assert.equal(run('missing.json','unavailable').pending,q.queueId);
  assert.deepEqual(read('version.json'),after);
  assert.equal(run(pin.file,'live').result,'no_changes');
  const narrow=read(pin.file);
  for (const dest of Object.keys(source.AD).slice(0,22))
    narrow.AD[dest]=source.AD[dest];
  fs.writeFileSync('narrow.json',JSON.stringify(narrow));
  run('narrow.json','quarantine');
  const limited=read('pending_review.json');
  assert(limited.updaterChangedRules<2500 && limited.reasons.some(r=>r.includes("Per-passport")));
  fs.writeFileSync('invalid.json','{');
  run('invalid.json');
  assert.equal(read('pending_review.json').queueId,limited.queueId);
  fs.appendFileSync(pin.file,' ');
  run('missing.json');
  assert.deepEqual(read('version.json'),after);
  console.log('Daily quarantine, fallback, recovery and integrity checks passed.');
} finally {
  process.chdir(root);
  fs.rmSync(tmp,{recursive:true,force:true});
}
