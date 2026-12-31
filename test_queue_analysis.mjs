import assert from 'node:assert/strict';
import {analyze,laoList,ordinaryRows,checkQuotes,sriLanka} from './queue_analysis.mjs';
import {normalizeOfficialBody as clean} from './official_source_contract.mjs';

const row=cells=>'<tr>'+cells.map(c=>'<td>'+c+'</td>').join('')+'</tr>';
const country=row(['1.', 'example','visa-free up to 90 days','other','visa-free up to 30 days within 180 days']);
const html='N – ordinary passport<table>'+row(['Visa regime by passport type'])+row(['D','S','N'])+country+'</table>';
assert.equal(ordinaryRows(html).get('example').days,30);
assert.equal(ordinaryRows(html).get('example').windowDays,180);
assert.equal(ordinaryRows(html.replace('>N<','>D<')).size,0);
assert(!ordinaryRows(html.replace('30 days','30 days except')).get('example'));
assert(!ordinaryRows(html.replace(country,country+country)).get('example'));
const list=Array.from({length:40},(_,i)=>(i+1)+'. example '+String.fromCharCode(97+Math.floor(i/26),97+i%26)).join(' ');
const lk='40 countries are eligible to obtain tourist visa (eta) free-of-charge for a period of 30 days. '+list+
  ' 2. nationals of the above-mentioned countries ordinary passports are required to obtain an electronic travel authorization (eta) prior to arrival in sri lanka';
assert.equal(sriLanka(lk).length,40);
assert.equal(sriLanka(lk.replace('40. example','39. example')).length,0);
assert.equal(sriLanka(lk.replace('are required','are not required')).length,0);
const e={source:{url:'https://example.org/'},quoteFragments:['example','test']};
const page={state:'reachable',finalUrl:e.source.url,normalizedText:'example test'};
assert.equal(checkQuotes(e,page).state,'text-present');
assert.equal(checkQuotes(e,{...page,normalizedText:'example'}).state,'quote-missing');
assert.equal(checkQuotes(e,{...page,finalUrl:'https://example.net/'}).state,'inspect-response');
assert.equal(checkQuotes(e,{...page,normalizedText:'captcha example test'}).state,'inspect-response');
assert.equal(checkQuotes(e,null).state,'unavailable');
const queue={changes:[{destination:'KZ',passport:'XX',before:{status:'visa free',days:30},after:{status:'eta',days:30}}]};
const before=structuredClone(queue);
const run=trusted=>analyze(queue,{destinations:[{iso2:'XX',name:'Example'}]},
  [{id:'kz-ordinary',destinationIso2:['KZ'],trusted,fetched:{html,normalizedText:clean(html)}}],'2026-12-31');
assert.equal(run(false).destinations[0].signals.length,0);
assert(run(true).destinations[0].signals[0].matchesCurrent);
assert(!run(true).destinations[0].signals[0].matchesProposal);
assert.equal(run(true).automaticPublicationAllowed,false);
assert.deepEqual(queue,before);
console.log('Queue, passport columns, exceptions, ETA and citation checks passed.');

const la='Who can apply for Lao eVisa<table>'+row(['Albania','Andorra',...list.split(' ')])+'</table>';
assert(laoList(la).has('albania'));
assert(!laoList(la+la).size);
assert(!laoList(la.replace('apply','not apply')).size);

import {temporaryWaivers} from './queue_analysis.mjs';
const az='iv group a visa-free regime is being applied by the republic of azerbaijan for the ordinary passport holders 6. japan from july 1, 2026 to july 1, 2027 3 times and up to 30 days per entry';
assert.equal(temporaryWaivers(az,'2026-06-30')[0].phase,'future');
assert.deepEqual(temporaryWaivers(az,'2026-12-31')[0],{passport:'JP',start:'2026-07-01',end:'2027-07-01',days:30,entries:3,phase:'in-window'});
assert.equal(temporaryWaivers(az,'2027-07-01')[0].phase,'recheck');
for(const invalid of [az+az,az.replace('ordinary','service'),az.replace('july 1','july 32'),az+' except weekends'])
  assert.deepEqual(temporaryWaivers(invalid,'2026-12-31'),[]);
