import { cookie, fail, json, randomId, readJSON } from "./http.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";

const encoder = new TextEncoder();
const tables = Object.freeze({
  poll: {
    ballot: "ballots",
    ticket: "poll_response_transfers",
    eventKey: "poll_id",
    visitorPrefix: "rl_v_",
    validCookie: /^[A-Za-z0-9_-]{30,128}$/,
  },
  series: {
    ballot: "series_ballots",
    ticket: "series_response_transfers",
    eventKey: "series_id",
    visitorPrefix: "rl_s_",
    validCookie: /^[a-f0-9]{64}$/,
  },
});
const expirySeconds = 15 * 60;
const codePattern = /^rl1_[0-9a-f]{64}$/;
const responseIdPattern = /^[0-9a-f]{32}$/;
const digest = async value => Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))),
  b => b.toString(16).padStart(2, "0")
).join("");
const tokenDigest = (kind, id, code) => digest(JSON.stringify(["rendeloom-response-transfer-v1", kind, id, code]));
const unavailable = () => fail(409, "这份回应无法转移，请从原设备重新创建转移链接。", "transfer_not_available");
const occupied = () => fail(409, "此浏览器已有一份回应，请使用另一浏览器，避免覆盖原有回应。", "transfer_target_occupied");
const sameDevice = () => fail(409, "这份回应已在当前浏览器中，无需转移。", "transfer_same_device");

// Only successful writes occasionally reclaim expired tickets in the same
// table. Bound rows by the expiry index; a cleanup failure must never make a
// completed transfer look unsuccessful to its recipient.
async function occasionallyPrune(env, table) {
  if (crypto.getRandomValues(new Uint8Array(1))[0] >= 16) return;
  try {
    await env.DB.prepare(
      `DELETE FROM ${table} WHERE ballot_id IN
        (SELECT ballot_id FROM ${table} WHERE expires_at<=unixepoch()
         ORDER BY expires_at LIMIT 50)`
    ).run();
  } catch {
    // The ticket operation was already committed; maintenance can retry.
  }
}

/**
 * Transfer possession of an existing anonymous ballot, including its identity and
 * all recorded choices. A ticket is a random bearer code; only its SHA-256
 * digest is retained, and only for this specific event and ballot. Issuing
 * again invalidates any previous code for the same response. A database
 * trigger makes recording consumption and moving editor ownership one atomic
 * SQL statement. No schedule or answer is rewritten.
 */
export async function handleResponseTransfer(req, env, { kind, id, operation }) {
  if (!Object.hasOwn(tables, kind) || !["issue", "redeem"].includes(operation) || !/^[\w-]{16,64}$/.test(id))
    throw new Error("Invalid response transfer route.");
  if (req.method !== "POST")
    fail(405, "此操作不受支持。", "method_not_allowed");
  const origin = req.headers.get("origin");
  if ((origin !== null && origin !== new URL(req.url).origin) || req.headers.get("sec-fetch-site") === "cross-site")
    fail(403, "请从本站重新操作。", "invalid_origin");
  const { ballot, ticket, eventKey, visitorPrefix, validCookie } = tables[kind];
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const consumeTrigger = ticket + "_consume";
  // A partially applied hosted migration must never consume a ticket without
  // moving the response. D1 and SQLite both expose the schema catalog.
  if (!await q("SELECT 1 AS ready FROM sqlite_schema WHERE type='trigger' AND name=? AND tbl_name=?", consumeTrigger, ticket).first())
    fail(503, "暂时无法处理，请稍后重试。", "transfer_unavailable");
  const rawCookie = cookie(req, visitorPrefix + id);
  if (!validCookie.test(rawCookie))
    fail(409, "请先打开邀约页面，再转移这份回应。", "transfer_browser_required");
  const editor = await digest(id + ":" + rawCookie);
  const network = clientNetwork(req, env);
  await rateLimit(env, [
    { scope: "response-transfer:net", identity: network, window: 900, max: 80 },
    { scope: "response-transfer:event-net", identity: [kind, id, network], window: 900, max: 30 },
    { scope: "response-transfer:device", identity: [kind, id, editor], window: 900, max: 12 },
  ]);
  const data = await readJSON(req, {maxBytes: 512});
  const hasIdentity = Object.hasOwn(data, "responseId");
  const expectedId = hasIdentity ? data.responseId : null;
  const validIdentity = !hasIdentity || (typeof expectedId === "string" && responseIdPattern.test(expectedId));
  if (operation === "issue") {
    if (Object.keys(data).length !== (hasIdentity ? 1 : 0))
      fail(400, "请求内容格式不正确。", "invalid_json");
    if (!validIdentity) fail(400, "回应标识不正确。", "invalid_response_id");
    const code = "rl1_" + randomId(32);
    const tokenHash = await tokenDigest(kind, id, code);
    // INSERT SELECT checks the current cookie's possession inside the same
    // statement that creates (or replaces) the ticket.
    const issued = await q(
      `INSERT INTO ${ticket}(ballot_id,token_hash,source_key,expires_at)
       SELECT id,?,editor_key,unixepoch()+? FROM ${ballot}
       WHERE ${eventKey}=? AND editor_key=? AND (? IS NULL OR id=?)
       ON CONFLICT(ballot_id) DO UPDATE SET token_hash=excluded.token_hash,
         source_key=excluded.source_key,expires_at=excluded.expires_at,target_key=NULL,consumed_at=NULL
       RETURNING ballot_id,expires_at`,
      tokenHash, expirySeconds, id, editor, expectedId, expectedId
    ).first();
    if (!issued) {
      if (hasIdentity) fail(409, "此浏览器的回应状态已改变，请查看最新回应后再操作。", "response_changed");
      unavailable();
    }
    await occasionallyPrune(env, ticket);
    return json({
      code,
      expiresAt: new Date(issued.expires_at * 1000).toISOString(),
      ballotId: issued.ballot_id,
    });
  }
  if (Object.keys(data).length !== (hasIdentity ? 2 : 1) || !validIdentity || typeof data.code !== "string" || !codePattern.test(data.code))
    unavailable();
  const tokenHash = await tokenDigest(kind, id, data.code);
  // The candidate row, current owner, event, target, time and unconsumed
  // status are all checked in the same write. The trigger moves editor_key
  // inside that statement, so expiry cannot split ownership from consumption.
  const transferred = await q(
    `UPDATE ${ticket} SET target_key=?,consumed_at=unixepoch()
     WHERE token_hash=? AND expires_at>unixepoch() AND consumed_at IS NULL AND source_key<>?
       AND (? IS NULL OR ballot_id=?)
       AND EXISTS(SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name=? AND tbl_name=?)
       AND EXISTS(SELECT 1 FROM ${ballot} b WHERE b.id=${ticket}.ballot_id
         AND b.${eventKey}=? AND b.editor_key=${ticket}.source_key
         AND NOT EXISTS(SELECT 1 FROM ${ballot} x WHERE x.${eventKey}=? AND x.editor_key=? AND x.id<>b.id))
     RETURNING ballot_id`,
    editor, tokenHash, editor, expectedId, expectedId, consumeTrigger, ticket, id, id, editor
  ).first();
  if (transferred) {
    await occasionallyPrune(env, ticket);
    return json({ok: true, ballotId: transferred.ballot_id});
  }
  // An exact retry from the already confirmed recipient is a read, not a
  // second transfer. Other devices, expired or replaced tickets all fail
  // identically without disclosing the respondent's details.
  const current = await q(
    `SELECT t.ballot_id,t.source_key,t.target_key,t.consumed_at,b.editor_key,
        EXISTS(SELECT 1 FROM ${ballot} x WHERE x.${eventKey}=? AND x.editor_key=? AND x.id<>b.id) AS occupied
      FROM ${ticket} t JOIN ${ballot} b ON b.id=t.ballot_id
      WHERE t.token_hash=? AND b.${eventKey}=? AND t.expires_at>unixepoch() AND (? IS NULL OR t.ballot_id=?)`,
    id, editor, tokenHash, id, expectedId, expectedId
  ).first();
  if (!current) unavailable();
  if (current.consumed_at !== null) {
    if (current.target_key === editor && current.editor_key === editor)
      return json({ok: true, ballotId: current.ballot_id});
    unavailable();
  }
  if (current.editor_key !== current.source_key) unavailable();
  if (current.source_key === editor) sameDevice();
  if (current.occupied) occupied();
  unavailable();
}
