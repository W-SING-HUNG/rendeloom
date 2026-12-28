import test from 'node:test';
import assert from 'node:assert/strict';
import { availableSlots, validateSchedule } from '../src/availability-engine.mjs';
import { describeBookingSlots } from '../public/booking-ui.js';
import { buildTimeGroups, createTimePickerState, resolveTimeGroup, timeRowPresentation, timeGroupPage } from '../public/time-picker.js';

function engineSlots(date, zone, { duration = 30, step = 30, windows = [['00:00','24:00']], busy = [] } = {}) {
  const result = availableSlots({
    schedule: { timezone: zone, weekly: Array.from({length: 7}, () => windows), exceptions: [] },
    type: { duration, step, minNotice: 0, bufferBefore: 0, bufferAfter: 0, dailyLimit: 0, horizonDays: 14 },
    now: Date.parse(date + 'T00:00:00Z') - 2 * 86400000, from: date, days: 1, busy,
  });
  return result.slots.map(slot => ({ date: slot.date, start: new Date(slot.start).toISOString(), end: new Date(slot.end).toISOString() }));
}
const modelFor = (slots, zone) => buildTimeGroups(describeBookingSlots(slots, zone).options, zone);

test('all real five-minute UTC and DST extreme slots remain individually selectable', () => {
  for (const [date, zone, expected] of [
    ['2027-01-04','UTC',288], ['2027-11-07','America/New_York',300], ['2027-03-14','America/New_York',276],
  ]) {
    const raw = engineSlots(date, zone, { duration: 5, step: 5 });
    assert.equal(raw.length, expected);
    for (const displayZone of [zone, 'UTC', 'Asia/Kathmandu', 'America/Los_Angeles']) {
      const model = modelFor(raw, displayZone);
      assert.equal(model.byId.size, expected);
      assert.deepEqual(model.groups.flatMap(g => g.slots.map(s => s.start)).sort(), raw.map(s => s.start).sort());
      assert.ok(model.groups.every(g => g.slots.length <= 12));
    }
  }
});

test('repeated wall-clock hours have distinct UTC offset groups and no nonexistent spring hour', () => {
  const fall = modelFor(engineSlots('2027-11-07','America/New_York',{duration: 5, step: 5}), 'America/New_York');
  const one = fall.groups.filter(g => g.hour === 1);
  assert.equal(one.length, 2);
  assert.notEqual(one[0].offset, one[1].offset);
  assert.ok(one.every(g => g.slots.length === 12));
  const repeated = one.map(g => g.slots.find(s => s.time === '01:30'));
  assert.notEqual(repeated[0].start, repeated[1].start);
  const labels = repeated.map(s => timeRowPresentation(s,'America/New_York',''));
  assert.notEqual(labels[0].label,labels[1].label);
  assert.notEqual(labels[0].details, labels[1].details);
  const spring = modelFor(engineSlots('2027-03-14','America/New_York',{duration: 5, step: 5}), 'America/New_York');
  assert.ok(!spring.groups.some(g => g.hour === 2));
});

test('selection restoration uses exact UTC start despite grouping and display timezone changes', () => {
  const raw = engineSlots('2027-01-04','UTC',{duration:15,step:15});
  const state = createTimePickerState();
  const chosen = raw.at(-1).start;
  const first = modelFor(raw,'UTC');
  assert.equal(resolveTimeGroup(first,state,chosen).key, first.byId.get(chosen).groupKey);
  state.groupKey = first.groups[7].key;
  assert.equal(resolveTimeGroup(first,state).key, state.groupKey);
  const next = modelFor(raw,'Asia/Shanghai');
  assert.equal(resolveTimeGroup(next,state,chosen).key,next.byId.get(chosen).groupKey);
  assert.notEqual(next.byId.get(chosen).date, first.byId.get(chosen).date);
  const removed = modelFor(raw.slice(0,1),'UTC');
  assert.equal(resolveTimeGroup(removed,state,chosen).key,removed.groups[0].key);
  assert.equal(removed.byId.has(chosen),false);
  assert.equal(resolveTimeGroup(modelFor([],'UTC'),state,chosen),null);
});

test('ordinary rows omit repeated date ranges while overnight and offset-transition rows retain needed facts', () => {
  const ordinary = modelFor(engineSlots('2027-01-04','UTC',{windows:[['09:00','16:00']]}),'UTC');
  const simple = ordinary.groups[0].slots[0];
  assert.deepEqual(timeRowPresentation(simple,'UTC','GMT'),{time:'09:00',details:'',label:`${simple.localDays} · ${simple.range} · ${simple.offset}`});
  const night = modelFor(engineSlots('2027-01-04','UTC',{duration:30,step:15}),'UTC');
  const crosses = [...night.byId.values()].find(s => s.time === '23:45');
  const detailed = timeRowPresentation(crosses,'UTC','GMT');
  assert.equal(detailed.time, crosses.range);assert.equal(detailed.details,crosses.localDays);
  const spring = modelFor(engineSlots('2027-03-14','America/New_York',{duration:30,step:15}), 'America/New_York');
  const transition = [...spring.byId.values()].find(s => s.offset.includes(' → '));
  assert.ok(transition);
  const offset = timeRowPresentation(transition,'America/New_York','');
  assert.equal(offset.time, transition.range);assert.equal(offset.details,transition.offset);
});

test('unavailable periods are not inferred from adjacent hours or count labels', () => {
  const now = '2027-01-04', raw = engineSlots(now,'UTC',{
    duration:30, step:15, windows:[['09:00','12:00'],['15:30','18:00']],
    busy:[{start:Date.parse(now+'T10:00Z'),end:Date.parse(now+'T11:00Z')}],
  });
  const model = modelFor(raw,'UTC');
  assert.equal(raw.length,15);
  assert.deepEqual(model.groups.flatMap(g=>g.slots.map(s=>s.start)),raw.map(s=>s.start));
  assert.ok(model.groups.every(g=>g.hour!==12&&g.hour!==13&&g.hour!==14));
  assert.ok(!model.byId.has(now+'T10:00:00.000Z'));
  assert.throws(()=>modelFor([raw[0],raw[0]],'UTC'),/Duplicate available start/);
});


test('legitimate adjacent-window step resets can exceed 12 starts per hour: all pages and chosen restoration are exact', () => {
  for (const [date, zone, windows, expected] of [
    ['2027-01-04','UTC',[['00:00','00:01'],['00:01','00:02'],['00:02','00:03'],['00:03','00:04'],['00:04','00:05'],['00:05','00:06'],['00:06','00:07'],['00:07','24:00']],294],
    ['2027-11-07','America/New_York',[['00:00','01:00'],['01:00','01:01'],['01:01','01:02'],['01:02','01:03'],['01:03','01:04'],['01:04','01:05'],['01:05','01:06'],['01:06','24:00']],310],
  ]) {
    assert.doesNotThrow(() => validateSchedule({ timezone: zone, weekly:Array.from({length:7},()=>windows), exceptions:[] }));
    const raw = engineSlots(date,zone,{duration:5,step:5,windows});
    assert.equal(raw.length, expected);
    const model = modelFor(raw,zone);
    assert.ok(model.groups.some(g=>g.slots.length>12));
    for (const g of model.groups) {
      const initial = timeGroupPage(g,createTimePickerState());
      assert.equal(initial.page,0);assert.ok(initial.items.length<=12);
      const items = Array.from({length:initial.pages},(_,page)=>timeGroupPage(g,{groupKey:g.key,page}).items).flat();
      assert.deepEqual(items.map(s=>s.start), g.slots.map(s=>s.start));
      assert.equal(timeGroupPage(g,{groupKey:g.key,page:999}).page, initial.pages-1);
      const chosen = g.slots.at(-1).start;
      const restored = timeGroupPage(g,createTimePickerState(),chosen);
      assert.equal(restored.page,initial.pages-1);assert.ok(restored.items.some(s=>s.start===chosen));
    }
  }
});
