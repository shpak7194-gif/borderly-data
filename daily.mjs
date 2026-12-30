import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

const read = file => JSON.parse(fs.readFileSync(file));
const run = (script, args=[], env=process.env) => {
  const result = spawnSync(process.execPath,[script,...args],{stdio:'inherit',env});
  if (result.error) throw result.error;
  return result.status;
};
for (const file of ['daily_status.json','update_result.txt','bulk_update_review.json','blocked_source.json'])
  fs.rmSync(file,{force:true});
for (const script of ['validate_release_artifacts.mjs','validate_passport_index_exactness.mjs'])
  assert.equal(run(script),0,script);
const before = read('version.json');
if(process.argv.includes('--approved')) await (await import('./approved_rules.mjs')).activate();
const env = {...process.env, OFFICIAL_CHECKS_OFFLINE:'1'};
const manual = process.argv.includes('--pinned-source');
const code = manual ? 44 : run('update_visa_data.mjs',[],env);
const mode = new Map([[0,'live'],[42,'quarantine'],[43,'unavailable'],[44,'manual']]).get(code);
assert(mode && (code!==44 || manual),'Unexpected updater failure');
const queue = 'pending_review.json';
if (code!==0) {
  delete env.UPSTREAM_FILE;
  assert.equal(run('update_visa_data.mjs',['--pinned-source'],env),0,'Fallback failed');
  assert.deepEqual(read('version.json').sourceSnapshots,before.sourceSnapshots);
} else if (fs.existsSync(queue)) {
  fs.writeFileSync(queue,'{"published":false,"state":"superseded-by-safe-feed"}\n');
}
const result = fs.readFileSync('update_result.txt','utf8').trim();
assert(['no_changes','updated'].includes(result));
assert.equal(read('version.json').version,before.version+Number(result==='updated'));
assert.equal(run("validate_official_evidence.mjs",["--compare-baseline",before.database]),0,"Evidence failed");
if (code===42 && result==='updated') {
  // Recompute the review against the new official release. No second import.
  const hash=read('bulk_update_review.json').sourceSnapshot.sha256;
  assert.equal(run('update_visa_data.mjs',['--review-only'],
    {...env,UPSTREAM_FILE:'blocked_source.json'}),0,'Cannot rebuild quarantine');
  const review=read('bulk_update_review.json');
  assert.equal(review.sourceSnapshot.sha256,hash);
  assert.equal(review.baseline,read('version.json').databaseSha256);
}
if (code===42) {
  const {generatedAt,...review} = read('bulk_update_review.json');
  delete review.sourceSnapshot.updated;
  fs.writeFileSync(queue,JSON.stringify(review,null,2)+'\n');
}
const pending = fs.existsSync(queue) ? read(queue).queueId : null;
fs.writeFileSync('daily_status.json', JSON.stringify({mode,pending,result})+'\n');
if (code) console.warn('::warning::General feed not applied: '+mode);
