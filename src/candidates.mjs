import { fail, json, randomId, readJSON } from "./http.mjs";
import { accessArgs, assertManage, assertExpectedAccount, eventAccess, eventPermission } from "./event-access.mjs";
import { enoughFutureSlots, futureScheduleSQL, instant } from "./lifecycle.mjs";

const replyValues=new Set(["yes","maybe","no"]);
const revisionOf=row=>Number(row.candidate_revision??1);
const historyOf=row=>JSON.parse(row.withdrawn_slots??"[]");
const historyCap=256;
const invalidChoices=()=>fail(400,"请回答每个候选时间");
export const candidateConflict=()=>fail(409,"候选时间已经更新，请按新的时间重新核对。","candidates_changed");

export function candidateView(row,manage=false){
  return {
    candidateRevision:revisionOf(row),
    ...(manage?{withdrawnSlots:historyOf(row)}:{})
  };
}
const requireRecord=data=>{
  if(!data||typeof data!=="object"||Array.isArray(data))
    fail(400,"请求内容格式不正确。","invalid_json");
};
export function assertCandidateRevision(data,row,requiredAfterChange=false){
  requireRecord(data);
  if(!Object.hasOwn(data,"candidateRevision")) {
    if(requiredAfterChange && revisionOf(row)>1) candidateConflict();
    return;
  }
  if(!Number.isSafeInteger(data.candidateRevision)||data.candidateRevision<1)
    fail(400,"候选时间版本不正确。","invalid_candidate_revision");
  if(data.candidateRevision!==revisionOf(row))candidateConflict();
}
export function activeVote(choices,slots){
  return Object.fromEntries(slots.filter(({id})=>replyValues.has(choices?.[id])).map(({id})=>[id,choices[id]]));
}
const futureVoteSlots=(slots,when=Date.now())=>slots.filter(s=>Date.parse(s.start)>when);
export function voteSummary(row,slots,people,when=Date.now()){
  const respondableSlotIds=futureVoteSlots(slots,when).map(s=>s.id);
  const complete=people.filter(person=>respondableSlotIds.every(id=>replyValues.has(person.choices?.[id]))).length;
  return {candidateRevision:revisionOf(row),respondableSlotIds,completeResponseCount:complete,pendingResponseCount:people.length-complete};
}
export function slotTotals(slots,people){
  return slots.map(({id})=>{
    const sum={slotId:id,yes:0,maybe:0,no:0,unanswered:0,requiredNo:0,requiredMaybe:0,requiredUnanswered:0};
    for(const person of people){
      const v=person.choices?.[id];
      if(replyValues.has(v)) sum[v]++;
      else sum.unanswered++;
      if(person.required){
        if(v==="no") sum.requiredNo++;
        else if(v==="maybe") sum.requiredMaybe++;
        else if(v!=="yes") sum.requiredUnanswered++;
      }
    }
    return sum;
  });
}
export function parseActiveChoices(input,slots,row,candidateRevision,when=Date.now()){
  if(!input||typeof input!=="object"||Array.isArray(input))invalidChoices();
  const active=new Set(slots.map(s=>s.id)),history=new Set(historyOf(row).map(s=>s.id)),entries=Object.entries(input);
  if(entries.some(([id,v])=>!replyValues.has(v)||(!active.has(id)&&!history.has(id)))) invalidChoices();
  const future=futureVoteSlots(slots,when),writable=new Set(future.map(s=>s.id));
  if(!future.length)candidateConflict();
  // A current client that includes a just-started time has an outdated form.
  // Old clients sent every active option; ignore their past values instead of
  // altering historical votes or creating a new answer after the start time.
  if(candidateRevision!==undefined&&entries.some(([id])=>active.has(id)&&!writable.has(id)))candidateConflict();
  if(entries.every(([id])=>active.has(id))&&future.every(({id})=>Object.hasOwn(input,id)))
    return Object.fromEntries(future.map(({id})=>[id,input[id]]));
  if(candidateRevision===undefined && (entries.some(([id])=>history.has(id)) ||
     (revisionOf(row)>1 && future.some(s=>!Object.hasOwn(input,s.id)) &&
      future.filter(s=>!Object.hasOwn(input,s.id)).every(s=>s.addedAt))))
    candidateConflict();
  invalidChoices();
}

// A candidate can begin between the initial read and a ballot's write even
// without a candidate revision. Check the exact future set with one DB clock.
export function futureVoteSQL(table){
  if(!["polls","series"].includes(table))throw Error("Unsupported ballot table");
  const live=`SELECT json_extract(c.value,'$.id') AS id FROM json_each(${table}.slots) c
    WHERE julianday(json_extract(c.value,'$.start'))>julianday('now')`;
  return `EXISTS(SELECT 1 FROM (SELECT ? AS ids) expected
    WHERE json_array_length(expected.ids)=(SELECT count(*) FROM (${live}))
    AND NOT EXISTS(SELECT 1 FROM json_each(expected.ids) submitted
      WHERE submitted.value NOT IN (${live})))`;
}
export async function assertFutureVote(db,table,id,ids){
  const guard=futureVoteSQL(table);
  const row=await db.prepare(`SELECT ${guard} AS matches FROM ${table} WHERE id=?`)
    .bind(ids,id).first();
  if(!row?.matches)candidateConflict();
}

// Votes for withdrawn candidates stay in storage for history. Only transfer the
// currently active choices for result calculation, including past active times
// that a user may inspect in their own read-only record. No-history reads retain
// the inexpensive original path.
export function activeBallotScopeSQL(table){
  if(!["polls","series"].includes(table))throw Error("Unsupported ballot projection");
  // Materialize the one event's candidate IDs once, not once per historic vote.
  return `WITH candidate_scope AS MATERIALIZED
    (SELECT slots,withdrawn_slots='[]' AS no_history FROM ${table} WHERE id=?),
    candidate_ids AS MATERIALIZED
    (SELECT json_extract(c.value,'$.id') AS id FROM candidate_scope,json_each(candidate_scope.slots) c)`;
}
export function activeBallotChoicesSQL(table,alias){
  if(!["polls","series"].includes(table)||!["b","ballots","series_ballots"].includes(alias))
    throw Error("Unsupported ballot projection");
  return `CASE WHEN (SELECT no_history FROM candidate_scope)
    THEN ${alias}.choices ELSE (
      SELECT json_group_object(answer.key,answer.value) FROM json_each(${alias}.choices) answer
      WHERE answer.key IN (SELECT id FROM candidate_ids)
    ) END`;
}

// This is deliberately an outer SELECT: it is a pure read in the same
// snapshot as event metadata, not a CTE-prefixed statement whose final operation
// could be a write. The self-hosted adapter can use a WAL read transaction.
export function activeBallotsReadSQL(table){
  if(!["polls","series"].includes(table))throw Error("Unsupported ballot table");
  const ballots=table==="polls"?"ballots":"series_ballots",fk=table==="polls"?"poll_id":"series_id";
  return `SELECT id,name,choices,required,mine FROM (
    ${activeBallotScopeSQL(table)}
    SELECT b.id,b.name,${activeBallotChoicesSQL(table,"b")} AS choices,b.required,b.editor_key=? AS mine,b.rowid AS ballot_order
    FROM ${ballots} b WHERE b.${fk}=?
  ) ORDER BY ballot_order`;
}

// Evaluate the prospective schedule using the same database clock as the actual
// write, so a confirmation delayed across a candidate's start cannot withdraw it.
function futureNextSQL(table){
  if(table==="polls")return "EXISTS(SELECT 1 FROM json_each(?) c WHERE julianday(json_extract(c.value,'$.start'))>julianday('now'))";
  return `(WITH RECURSIVE future(start_ms) AS (
    SELECT CAST(ROUND((julianday(json_extract(c.value,'$.start'))-2440587.5)*86400000) AS INTEGER) FROM json_each(?) c
    WHERE julianday(json_extract(c.value,'$.start'))>julianday('now')
  ), greedy(start_ms,n) AS (
    SELECT min(start_ms),1 FROM future
    UNION ALL SELECT (SELECT min(start_ms) FROM future WHERE start_ms>=g.start_ms+series.duration*60000),g.n+1
    FROM greedy g WHERE g.start_ms IS NOT NULL AND g.n<series.session_count
  ) SELECT count(*) FROM greedy WHERE start_ms IS NOT NULL)>=series.session_count`;
}
export async function candidates(req,env,ctx){
  const m=/^\/api\/(polls|series)\/([\w-]{16,64})\/candidates$/.exec(new URL(req.url).pathname);
  if(!m)return null;
  if(req.method!=="PUT")fail(405,"不支持此操作。","method_not_allowed");
  const [,table,id]=m,db=env.DB,u=ctx.user,q=(sql,...args)=>db.prepare(sql).bind(...args),isSeries=table==="series";
  if(!u)fail(401,"请先登录。","authentication_required");
  const lookup=()=>q(`SELECT * FROM ${table} WHERE id=?`,id).first();
  const row=await lookup();
  if(!row)fail(404,"找不到这个活动。");
  assertManage(await eventAccess(db,row,u),u);
  if(row.status!=="open")fail(409,"请先重新开放活动，再调整候选时间。","candidates_closed");
  const data=await readJSON(req);
  requireRecord(data);
  assertExpectedAccount(data,u);
  const {revision,add,remove}=data,max=isSeries?18:32,min=isSeries?Math.max(3,row.session_count):2;
  if(!Number.isSafeInteger(revision)||revision<1||!Array.isArray(add)||!Array.isArray(remove)||add.length>max||remove.length>max)
    fail(400,"请填写有效的候选时间调整。","invalid_candidates");
  if(revision!==revisionOf(row))candidateConflict();
  const current=JSON.parse(row.slots),history=historyOf(row),removed=new Set(remove),byId=new Map(current.map(s=>[s.id,s]));
  if(removed.size!==remove.length||remove.some(id=>typeof id!=="string"||!byId.has(id)))
    fail(400,"请选择本活动当前的候选时间。","invalid_candidates");
  const when=Date.now(),at=new Date(when).toISOString(),times=add.map(instant),departing=current.filter(s=>removed.has(s.id));
  if(departing.some(s=>Date.parse(s.start)<=when))fail(400,"已开始的候选时间不能撤回。","past_time");
  if(times.some(x=>Date.parse(x)<=when))fail(400,"请选择不重复的未来候选时段","past_time");
  const live=current.filter(s=>!removed.has(s.id));
  if(new Set([...live.map(s=>s.start),...times]).size!==live.length+times.length)
    fail(400,"请选择不重复的未来候选时段","invalid_candidates");
  if(live.length+times.length<min||live.length+times.length>max)
    fail(400,isSeries?"请保留 3 至 18 个候选时间，并满足场次数量。":"请保留 2 至 32 个候选时间。","candidate_limit");
  if(history.length+departing.length>historyCap)
    fail(409,"撤回记录已达上限，请复制活动重新选择时间。","candidate_history_limit");
  if(row.reply_deadline&&Date.parse(row.reply_deadline)>when&&times.some(x=>Date.parse(x)<Date.parse(row.reply_deadline)))
    fail(400,"回应截止必须在当前时间之后、最早一个未来候选开始前。","invalid_deadline");
  if(!times.length&&!departing.length) {
    const fresh=await q(`SELECT slots,withdrawn_slots,candidate_revision FROM ${table}
      WHERE id=? AND status='open' AND candidate_revision=? AND lifecycle_revision=? AND ${eventPermission(table)}`,
      id,revision,row.lifecycle_revision,...accessArgs(u)).first();
    if(!fresh){
      const latest=await lookup();
      if(!latest)fail(404,"找不到这个活动。");
      assertManage(await eventAccess(db,latest,u),u);
      candidateConflict();
    }
    return json({ok:true,changed:false,slots:JSON.parse(fresh.slots),...candidateView(fresh,true)});
  }
  const ids=new Set([...current,...history].map(s=>s.id));
  const next=live.concat(times.map(start=>{
    let id;do{id=randomId(8)}while(ids.has(id));ids.add(id);
    return {id,start,addedAt:at};
  })).sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));
  const withdrawn=history.concat(departing.map(s=>({...s,withdrawnAt:at})));
  if(!enoughFutureSlots({...row,slots:next},when))
    fail(400,isSeries?"请保留足够不重叠的未来时段，以安排全部场次。":"请至少保留一个未来候选时间。","insufficient_future_candidates");
  const nextJSON=JSON.stringify(next);
  const updated=await q(`
    UPDATE ${table} SET slots=?,withdrawn_slots=?,candidate_revision=candidate_revision+1,lifecycle_revision=lifecycle_revision+1
    ${isSeries?",revision=revision+1":""},
    replies_paused=CASE WHEN NOT (${futureScheduleSQL(table)}) THEN 1 ELSE replies_paused END
    WHERE id=? AND status='open' AND candidate_revision=? AND lifecycle_revision=? AND ${eventPermission(table)}
    AND NOT EXISTS(SELECT 1 FROM json_each(?) a WHERE julianday(a.value)<=julianday('now'))
    AND NOT EXISTS(SELECT 1 FROM json_each(?) r WHERE julianday(r.value)<=julianday('now'))
    AND NOT EXISTS(SELECT 1 FROM json_each(?) a WHERE reply_deadline IS NOT NULL AND julianday(reply_deadline)>julianday('now') AND julianday(a.value)<julianday(reply_deadline))
    AND ${futureNextSQL(table)}
    RETURNING slots,withdrawn_slots,candidate_revision`,
    nextJSON,JSON.stringify(withdrawn),id,revision,row.lifecycle_revision,...accessArgs(u),
    JSON.stringify(times),JSON.stringify(departing.map(s=>s.start)),JSON.stringify(times),nextJSON).first();
  if(!updated){
    const latest=await lookup();
    if(!latest)fail(404,"找不到这个活动。");
    assertManage(await eventAccess(db,latest,u),u);
    candidateConflict();
  }
  return json({ok:true,changed:true,slots:JSON.parse(updated.slots),...candidateView(updated,true)});
}
