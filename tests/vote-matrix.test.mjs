import test from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../public/i18n.js";
import { voteMatrixRows } from "../public/vote-matrix.js";

const config = (kind, values={}) => ({
  labels: { yes: "Yes", maybe: "Maybe", no: "No" },
  symbols: { yes: "check", maybe: "maybe", no: "no" },
  values, nameForSlot: id => (kind === "series" ? "choice-" : "s:") + id,
  kind, duration: 30,
});
test("long ballots retain every independent required native group and repeat compact choice headers", () => {
  setLocale("en");
  for (const [kind,count,base] of [["poll",32,"s:"],["series",18,"choice-"]]) {
    const rows = Array.from({length: count}, (_,i) => ({
      id: "slot-"+i, start: new Date(Date.UTC(2027,0,3,8)+i*86400000).toISOString()
    }));
    const values=Object.fromEntries(rows.map((r,i)=>[r.id,["yes","maybe","no"][i%3]]));
    const actual=voteMatrixRows(rows,"UTC",config(kind,values));
    assert.equal((actual.match(/<fieldset /g)||[]).length,count);
    assert.equal((actual.match(/<input type="radio"/g)||[]).length,count*3);
    assert.equal((actual.match(/ required>/g)||[]).length,count*3);
    assert.equal((actual.match(/checked required>/g)||[]).length,count);
    assert.equal((actual.match(/class="vote-matrix-header(?: vote-matrix-header-repeat)?"/g)||[]).length,Math.ceil(count/6));
    for(const [id,value] of Object.entries(values)) {
      assert.ok(actual.includes(`name="${base}${id}" value="${value}" checked required`));
    }
  }
});

test("calendar-day grouping follows display timezone and restates dates after a bounded number of times", () => {
  setLocale("en");
  const rows=Array.from({length: 8},(_,i)=>({
    id:"slot-"+i,start:new Date(Date.UTC(2026,11,31,12,0)+i*1800000).toISOString()
  }));
  const html=voteMatrixRows(rows,"UTC",config("poll"));
  assert.equal((html.match(/vote-matrix-date-start"/g)||[]).length,2);
  assert.equal((html.match(/vote-matrix-repeat-date"/g)||[]).length,6);
  const different=voteMatrixRows([
    {id:"a",start:"2026-12-31T15:30:00Z"},{id:"b",start:"2026-12-31T16:30:00Z"}
  ],"Asia/Shanghai",config("series"));
  assert.equal((different.match(/vote-matrix-date-start"/g)||[]).length,2);
  assert.match(different,/Dec 31/);
  assert.match(different,/Jan 1/);
});

test("repeated daylight-saving clock times display distinct starting offsets and accessible full dates", () => {
  setLocale("en");
  const html=voteMatrixRows([
    {id:"first",start:"2027-11-07T05:30:00Z"},
    {id:"second",start:"2027-11-07T06:30:00Z"}
  ],"America/New_York",config("poll"));
  assert.match(html,/01:30 · GMT-4/);
  assert.match(html,/01:30 · GMT-5/);
  assert.equal((html.match(/<legend class="sr">/g)||[]).length,2);
  assert.match(html,/name="s:first"/);
  assert.match(html,/name="s:second"/);
  assert.doesNotMatch(html,/type="hidden"/);
  setLocale("zh");
  assert.match(voteMatrixRows([{id:"z",start:"2027-01-01T00:30:00Z"}],"UTC",config("series")),/开始时间/);
});
