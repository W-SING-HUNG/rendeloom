import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../public/i18n.js";
import { answeredCount, responseProgress, recordedResponse } from "../public/response-progress.js";

const slots = [{id:"a"},{id:"b"},{id:"c"}];
test("response progress reflects only valid choices for the actual offered slots", () => {
  assert.equal(answeredCount(slots), 0);
  assert.equal(answeredCount(slots, {a:"yes",b:"maybe",c:"no",outside:"yes"}),3);
  assert.equal(answeredCount(slots, {a:"yes",b:"invalid",outside:"yes"}),1);
  assert.match(responseProgress(slots, {a:"no"}), /max="3" value="1"/);
  assert.match(responseProgress(slots, {}), /max="3" value="0"/);
});
test("response feedback is explicit about a real recorded response, editable changes, and demo state", () => {
  try {
    setLocale("en");
    assert.match(responseProgress(slots, {a:"yes",b:"maybe"}), /2 of 3 times selected/);
    assert.match(recordedResponse(), /Your response is recorded/);
    assert.match(recordedResponse({editable:true}), /Submit again to save any changes/);
    assert.match(recordedResponse({demo:true}), /Demo response recorded/);
    setLocale("zh");
    assert.match(responseProgress(slots, {a:"yes",b:"maybe"}), /已选择 2 \/ 3 个时段/);
    assert.match(recordedResponse({editable:true}), /修改后请再次提交/);
  } finally {
    setLocale("zh");
  }
});

test("quick answers only appear on long ballots and never select or submit on render", () => {
  const make = n => Array.from({length:n},(_,id)=>({id:"time-"+id}));
  assert.doesNotMatch(responseProgress(make(6),{}),/data-ballot-tools/);
  const long=responseProgress(make(7),{});
  assert.match(long,/data-fill-options/);
  assert.equal((long.match(/type="button" data-fill-end/g)||[]).length,1);
  assert.doesNotMatch(responseProgress(make(6),{}),/data-fill-end/);
  for (const value of ["yes","maybe","no"])
    assert.match(long,new RegExp('type="button" data-fill="' + value + '"'));
  assert.doesNotMatch(long,/type="submit"|checked/);
});
