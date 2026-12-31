import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseSeries,seriesStats} from '../src/series-engine.mjs';

const base=Date.parse('2031-03-09T06:00:00Z');
const mkSlot=(id,mins)=>({id,start:new Date(base+mins*60_000).toISOString()});
const cmp=(a,b)=>{for(let i=0;i<a.length;i++) {if(a[i]!==b[i]) return a[i]<b[i]?-1:1;} return 0;};

// Independent, intentionally simple oracle: enumerate bit subsets rather than
// production's recursive search; sort per-member confirmed attendance rather
// than using its histogram or calling its scoring helpers.
function oracle(slots, people, count, duration) {
  const ordered=slots.filter(slot=>people.every(person=>['yes','maybe','no'].includes(person.choices[slot.id])))
    .sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id.localeCompare(b.id));
  let best=null, score=null;
  for(let mask=0;mask<2**ordered.length;mask++){
    const selected=ordered.filter((_,i)=>(mask>>>i)&1);
    if(selected.length!==count)continue;
    if(selected.some((s,i)=>i&&Date.parse(s.start)<Date.parse(selected[i-1].start)+duration*60_000))continue;
    const rows=people.map(p=>({required:p.required,answers:selected.map(s=>p.choices[s.id])}));
    const countState=(rows,state)=>rows.flatMap(row=>row.answers).filter(a=>a===state).length;
    const lex=rows.map(row=>row.answers.filter(a=>a==='yes').length).sort((a,b)=>a-b).map(v=>-v);
    const q=rows.filter(row=>row.required);
    const s=[countState(q,'no'),countState(q,'maybe'),...lex,
      countState(rows,'no'),-countState(rows,'yes'),...selected.map(x=>ordered.indexOf(x))];
    if(score===null||cmp(s,score)<0){score=s;best=selected.map(x=>x.id);}
  }
  return best;
}
function rng(seed){let n=seed>>>0;return limit=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n%limit;};}
function shuffled(xs,random){const a=[...xs];for(let i=a.length-1;i>0;i--){const j=random(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}

test('multi-session recommendation agrees with independent exhaustive leximin oracle across 250 inputs',()=>{
 const random=rng(0x19187bb);
 for(let round=0;round<250;round++){
   const count=2+random(4),size=3+random(8),p=random(11),duration=[30,60,90,120][random(4)];
   let step=0;
   const slots=Array.from({length:size},(_,i)=>{step+=15+15*random(8);return mkSlot('t'+i,step);});
   const people=Array.from({length:p},(_,i)=>({id:'p'+i,required:random(3)===0,choices:Object.fromEntries(slots.map(s=>[s.id,['no','maybe','yes'][random(3)]]))}));
   const expected=oracle(slots,people,count,duration);
   const actual=chooseSeries(shuffled(slots,random),shuffled(people,random),count,duration);
   assert.deepEqual(actual?.slotIds??null,expected,'round '+round);
   if(actual){
      assert.equal(actual.nonOverlapping,true);
      assert.equal(actual.slotIds.length,count);
      assert.equal(actual.histogram.reduce((a,b)=>a+b,0),p);
      assert.equal(actual.coverage.length,p);
      assert.equal(actual.perSession.reduce((sum,s)=>sum+s.yes+s.no+s.maybe,0),count*p);
   }
 }
});

test('half-open duration permits touching slots and rejects one-minute overlap even across DST date',()=>{
 const slots=[mkSlot('first',30),mkSlot('touches',90),mkSlot('overlaps',89)];
 assert.deepEqual(chooseSeries(slots,[],2,60).slotIds,['first','touches']);
 assert.equal(chooseSeries([slots[0],slots[2]],[],2,60),null);
});

test('necessary-member priority dominates maximizing aggregate confirmations',()=>{
 const slots=[mkSlot('a',0),mkSlot('b',60),mkSlot('c',120)];
 const people=[{id:'required',required:true,choices:{a:'no',b:'yes',c:'yes'}},
 ...Array.from({length:10},(_,i)=>({id:'p'+i,choices:{a:'yes',b:'no',c:'yes'}}))];
 assert.deepEqual(chooseSeries(slots,people,2,60).slotIds,['b','c']);
});

test('leximin gives every member a turn rather than repeatedly favoring a majority',()=>{
 const slots=[mkSlot('a',0),mkSlot('b',60),mkSlot('c',120)];
 const people=[{id:'rare',choices:{a:'no',b:'no',c:'yes'}},
 ...Array.from({length:8},(_,i)=>({id:'p'+i,choices:{a:'yes',b:'yes',c:'no'}}))];
 const result=chooseSeries(slots,people,2,60);
 assert.deepEqual(result.slotIds,['a','c']);
 assert.equal(result.allCovered,true);
 assert.equal(result.histogram[0],0);
});

test('maximum supported input is deterministic and returns valid aggregate accounting',()=>{
 const random=rng(0xb17a), slots=Array.from({length:18},(_,i)=>mkSlot('s'+i,60*i));
 const people=Array.from({length:80},(_,i)=>({id:'p'+i,required:i<4,
  choices:Object.fromEntries(slots.map(s=>[s.id,['yes','maybe','no'][random(3)]]))}));
 const first=chooseSeries(slots,people,5,60);
 const second=chooseSeries([...slots].reverse(),[...people].reverse(),5,60);
 assert.deepEqual(first.slotIds,second.slotIds);
 assert.equal(first.slotIds.length,5);
 assert.equal(first.histogram.reduce((a,b)=>a+b,0),80);
 assert.equal(first.perSession.reduce((n,s)=>n+s.yes+s.no+s.maybe,0),400);
 assert.ok(first.evaluated>0);
 assert.equal(chooseSeries([...slots,mkSlot('too-many',10000)],people,5,60),null);
 assert.equal(chooseSeries(slots,[...people,people[0]],5,60),null);
});

test('partially answered new times cannot outrank reviewed series combinations',()=>{
 const slots=[mkSlot('a',0),mkSlot('b',60),mkSlot('new',120),mkSlot('also-new',180)];
 const people=[
  {id:'required',required:true,choices:{a:'yes',b:'maybe'}},
  {id:'friend',choices:{a:'no',b:'yes',new:'yes'}}
 ];
 assert.deepEqual(chooseSeries(slots,people,2,60).slotIds,['a','b']);
 assert.equal(chooseSeries(slots,people,3,60),null);
 const chosen=seriesStats(slots,people,['new','also-new'],60);
 assert.deepEqual(chosen.perSession.map(s=>[s.yes,s.no,s.maybe,s.unanswered]),[[1,0,0,1],[0,0,0,2]]);
 assert.equal(chosen.totalNo,0);assert.equal(chosen.totalUnanswered,3);assert.equal(chosen.requiredNo,0);
 assert.equal(chosen.requiredUnanswered,2);
 assert.deepEqual(chosen.coverage.map(s=>[s.yes,s.possible,s.unanswered]),[[0,0,2],[1,1,1]]);
});

test('mixed coverage, missing responses and time ties agree with exhaustive attendee ranking', () => {
  let seed = 0x249b6;
  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  }
  const pick = (limit) => Math.floor(next() * limit);
  let withResult = 0, withoutResult = 0;
  for (let trial = 0; trial < 384; trial++) {
    const ratio = [0, 0.06, 0.49, 0.5, 0.51, 0.94, 1][trial % 7];
    const count = 2 + pick(4), duration = [15, 30, 45, 60][pick(4)];
    let minute = 0;
    const slots = Array.from({length: 5 + pick(4)}, (_, i) => {
      minute += pick(4) * 15;
      return mkSlot('s' + i, minute);
    });
    const size = [0, 1, 5, 24, 80][pick(5)];
    const people = Array.from({length: size}, (_, i) => ({
      id: 'p' + i, required: next() < 0.2,
      choices: Object.fromEntries(slots.map(s => [
        s.id, next() < ratio ? 'yes' : next() < 0.5 ? 'maybe' : 'no',
      ])),
    }));
    if (size && trial % 3 === 0) delete people[pick(size)].choices[slots[pick(slots.length)].id];
    const input = shuffled(slots, pick);
    const actual = chooseSeries(input, people, count, duration);
    assert.deepEqual(actual?.slotIds ?? null, oracle(input, people, count, duration), 'trial ' + trial);
    if (actual) {
      withResult++;
      const expectedBins = Array(count + 1).fill(0);
      for (const person of people)
        expectedBins[actual.slotIds.filter(id => person.choices[id] === 'yes').length]++;
      assert.deepEqual(actual.histogram, expectedBins);
    } else withoutResult++;
  }
  assert.ok(withResult > 0 && withoutResult > 0);
});

test('ties retain the first chronological selection when every ballot is identical', () => {
  const slots = Array.from({length: 18}, (_, i) => mkSlot('s' + i, 30 * i));
  for (const [answer, covered] of [['yes', 5], ['maybe', 0], ['no', 0]]) {
    const people = Array.from({length: 80}, (_, i) => ({
      id: 'p' + i, required: false,
      choices: Object.fromEntries(slots.map(s => [s.id, answer])),
    }));
    const result = chooseSeries([...slots].reverse(), people, 5, 30);
    assert.deepEqual(result.slotIds, slots.slice(0, 5).map(s => s.id));
    assert.equal(result.histogram[covered], 80);
    assert.equal(result.evaluated, 8568);
  }
});
