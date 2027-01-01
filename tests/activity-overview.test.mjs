import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale } from "../public/i18n.js";
import {
  activityMode,
  activityMatches,
  activityCounts,
  activityLabel,
  activityFilterOptions,
  activityFilterButtons,
  activityRow,activityRowLabel,activitySearchField,activitySelectField,
} from "../public/activity-overview.js";

const rows = Object.freeze([
  Object.freeze({ id: "a", status: "open", repliesOpen: true }),
  Object.freeze({ id: "b", status: "open", repliesOpen: true }),
  Object.freeze({ id: "c", status: "open", repliesOpen: false }),
  Object.freeze({ id: "d", status: "final", repliesOpen: false }),
  Object.freeze({ id: "e", status: "open", archived: true }),
  Object.freeze({ id: "f", status: "final", archived: true }),
]);

test("overview reflects real current, open, closed, confirmed and archived records, without double counting", () => {
  assert.deepEqual(activityCounts(rows), { all: 4, open: 2, closed: 1, final: 1, archived: 2 });
  assert.deepEqual(activityCounts([]), { all: 0, open: 0, closed: 0, final: 0, archived: 0 });
  assert.deepEqual(rows.map(activityMode), ["open", "open", "closed", "final", "archived", "archived"]);
  assert.deepEqual(rows.filter((r) => activityMatches(r, "current")).map((r) => r.id), ["a", "b", "c", "d"]);
  assert.deepEqual(rows.filter((r) => activityMatches(r, "archived")).map((r) => r.id), ["e", "f"]);
  assert.deepEqual(activityCounts(rows.slice(2, 4)), { all: 2, open: 0, closed: 1, final: 1, archived: 0 });
});

test("shared activity controls use the selected locale, true counts and stable values", () => {
  try {
    setLocale("en");
    assert.match(activityFilterOptions(rows), /value="current">Current \(4\)/);
    assert.match(activityFilterOptions(rows, {currentValue:"all"}), /value="all">Current \(4\)/);
    assert.match(activityFilterOptions(rows), /value="closed">Responses closed \(1\)/);
    assert.match(activityFilterButtons(rows, "open"), /data-filter="open" aria-pressed="true"/);
    assert.match(activityFilterButtons(rows, "open"), /data-count="archived">2/);
    setLocale("zh");
    assert.equal(activityLabel("open"), "征集中");
    assert.match(activityFilterOptions(rows), /value="final">已定时间 \(1\)/);
  } finally {
    setLocale("zh");
  }
});

test("all activity list surfaces share an escaped title, explicit state and native labeled controls",()=>{
  try{
    setLocale("en");
    assert.equal(activityRowLabel("open"),"Replies open");
    assert.match(activityFilterOptions(rows,{compact:true}),/value="open">Open \(2\)/);
    assert.match(activityFilterOptions(rows,{compact:true}),/value="closed">Closed \(1\)/);
    const props={href:'/p/"&',title:'<script>bad</script>',meta:['A&B','<private>'],mode:"closed"};
    for(const team of [false,true]){
      const html=activityRow({...props,team});
      assert.match(html,/activity-row-heading"><strong>&lt;script&gt;bad&lt;\/script&gt;<\/strong>/);
      assert.match(html,/pill closed">Replies closed/);
      assert.match(html,/A&amp;B/);
      assert.doesNotMatch(html,/<script>|<private>/);
      assert.match(html,/href="\/p\/&quot;&amp;"/);
    }
    assert.match(activitySearchField("search","Poll titles"),/<label[\s\S]*Search[\s\S]*type="search" id="search"/);
    assert.match(activitySelectField("filters","Status",activityFilterOptions(rows)),/<label[\s\S]*Status[\s\S]*select id="filters"/);
    setLocale("zh");
    assert.equal(activityRowLabel("closed"),"回应已关闭");
  }finally{setLocale("zh");}
});
