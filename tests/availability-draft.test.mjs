import test from "node:test";
import assert from "node:assert/strict";
import {availabilityRestore,sameAvailability} from "../public/availability-ui.js";
const baseline={timezone:"UTC",version:1,weekly:Array.from({length:7},()=>[["10:00","15:00"]]),
  exceptions:[{date:"2028-01-02",windows:[["12:00","14:00"]]}]};
const edit=changes=>({...structuredClone(baseline),...changes});
test("semantic availability comparison ignores only version/order, not incomplete input or genuine edits",()=>{
 const a=edit({version:2,exceptions:[{date:"2028-02-01",windows:[]},...baseline.exceptions]});
 const b={...a,version:3,exceptions:[...a.exceptions].reverse()};
 assert.ok(sameAvailability(a,b));
 assert.ok(!sameAvailability(baseline,edit({timezone:"Asia/Shanghai"})));
 const incomplete=edit({});incomplete.weekly[1][0][0]="";
 assert.ok(!sameAvailability(incomplete,baseline));
 assert.ok(sameAvailability(incomplete,structuredClone(incomplete)));
});
test("an equal successful save is never revived; a changed server version never rebases a draft",()=>{
 const dirty=edit({exceptions:[...baseline.exceptions,{date:"2028-02-01",windows:[]}]});
 const remembered={draft:dirty,baseline};
 const sameVersion=availabilityRestore(baseline,remembered);
 assert.equal(sameVersion.restored,true);assert.equal(sameVersion.conflict,false);
 assert.deepEqual(sameVersion.draft,dirty);
 const applied=availabilityRestore({...dirty,version:2},remembered);
 assert.equal(applied.restored,false);assert.equal(applied.conflict,false);assert.equal(applied.draft.version,2);
 const different=availabilityRestore(edit({timezone:"Asia/Shanghai",version:2}),remembered);
 assert.equal(different.restored,true);assert.equal(different.conflict,true);assert.equal(different.draft.version,1);
 assert.deepEqual(different.draft,dirty);assert.deepEqual(different.baseline,baseline);
});
