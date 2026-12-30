import { json, fail, readJSON, cookie } from "./http.mjs";
import { clientNetwork, rateLimit } from "./rate-limit.mjs";
import { COMMON_PASSWORD_SHA256 } from "./password-common.mjs";

const enc = new TextEncoder();
const ROUNDS = 100000; // Native Web Crypto PBKDF2 maximum on Workers.
const SESSION_TTL = 14 * 86400;
const MIN_NEW_PASSWORD = 15;
const commonPasswords = new Set(COMMON_PASSWORD_SHA256);
export const MAX_ACTIVE_SESSIONS = 20;
const bytes = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (a) =>
  Array.from(new Uint8Array(a), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
const unhex = (s) =>
  Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
const now = () => Math.floor(Date.now() / 1000);
const hash = async (s) =>
  hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const sql = (db, q, ...args) =>
  args.length ? db.prepare(q).bind(...args) : db.prepare(q);
const row = (db, q, ...args) => sql(db, q, ...args).first();
const exposed = ({ id, name, email }) => ({ id, name, email });
const sessionName = (req) =>
  new URL(req.url).protocol === "https:" ? "__Host-rl_session" : "rl_session";
const tokenCookie = (req, token, life = SESSION_TTL) =>
  `${sessionName(req)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${life}${new URL(req.url).protocol === "https:" ? "; Secure" : ""}`;
const deny = () => fail(401, "邮箱或密码不正确。", "invalid_credentials");
const noSession = () => fail(401, "请先登录。", "authentication_required");
const recoveryFail = () =>
  fail(401, "邮箱或恢复码不正确。", "invalid_recovery");
const DUMMY_SALT = "760657c6f6919628822e949048206610";

function emailInput(v) {
  if (typeof v !== "string")
    fail(400, "请输入有效的邮箱地址。", "invalid_email");
  const s = v.trim().toLowerCase();
  // ASCII mailbox including plus-addressing, punycode hostnames, and normal domain labels.
  const parts = s.split("@"),
    local = parts[0],
    host = parts[1];
  if (
    s.length > 254 ||
    parts.length !== 2 ||
    !local.length ||
    local.length > 64 ||
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !host.includes(".") ||
    host
      .split(".")
      .some(
        (x) =>
          !x.length ||
          x.length > 63 ||
          !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(x),
      )
  ) {
    fail(400, "请输入有效的邮箱地址。", "invalid_email");
  }
  return s;
}
function nameInput(v) {
  const s = typeof v === "string" ? v.normalize("NFC").trim() : "";
  if (!s || !s.isWellFormed() || [...s].length > 60 || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(s))
    fail(400, "称呼须为 1 至 60 个可显示字符。", "invalid_name");
  return s;
}
function passwordInput(v, isNew = true) {
  if (
    typeof v !== "string" ||
    !v.length ||
    !v.isWellFormed() ||
    [...v].length > 128 ||
    (isNew && [...v].length < MIN_NEW_PASSWORD)
  ) {
    if (!isNew) deny();
    fail(400, "请使用 15 至 128 个字符的密码。", "weak_password");
  }
  return v; // Passwords are intentionally not trimmed.
}
// Only new credentials are screened; existing passwords remain valid for
// login and confirmation. Every comparison is against the whole value, never
// an arbitrary substring or a character-class rule.
const comparison = (v) => v.normalize("NFC").toLowerCase();
async function checkNewPassword(password, { email, name }) {
  const candidate = comparison(password);
  const expected = [
    email,
    email.split("@")[0],
    name,
    "RendeLoomRendeLoom",
    "RendeLoomPassword",
    "RendeLoom Password",
    "passwordpassword",
    "123456789012345",
  ].map(comparison);
  if (expected.includes(candidate) || commonPasswords.has(await hash(password)))
    fail(400, "此密码较常见或容易猜到。请选择独有的长密码。", "predictable_password");
}
async function derive(password, salt, rounds = ROUNDS) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: unhex(salt),
        iterations: rounds,
        hash: "SHA-512",
      },
      key,
      256,
    ),
  );
}
function equalFixed(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function checkPassword(user, password) {
  const calculated = await derive(
    password,
    user?.password_salt ?? DUMMY_SALT,
    user?.password_rounds ?? ROUNDS,
  );
  return (
    equalFixed(calculated, user?.password_hash ?? "0".repeat(64)) && !!user
  );
}
function newRecovery() {
  return hex(bytes(20)).toUpperCase().match(/.{5}/g).join("-");
}
function normRecovery(x) {
  if (typeof x !== "string" || x.length > 100) return "";
  const compact = x.replaceAll("-", "").replaceAll(" ", "").toUpperCase();
  return /^[A-F0-9]{40}$/.test(compact) ? compact : "";
}
async function principalToken(req) {
  const v = cookie(req, sessionName(req));
  return typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? hash(v) : null;
}
export async function getUser(req, env,{expectedAccount=null}={}) {
  const token = await principalToken(req);
  if (!token) return null;
  const t = now(),
    user = await row(
      env.DB,
      `SELECT u.id,u.name,u.email,s.last_seen_at FROM users u JOIN auth_sessions s ON s.user_id=u.id AND s.version=u.auth_version WHERE s.token_hash=? AND s.expires_at>?`,
      token,
      t,
    );
  if (!user) return null;
  // Do not record device activity for a rejected stale-account request.
  if(expectedAccount!==null && user.id!==expectedAccount)return exposed(user);
  if (user.last_seen_at == null || user.last_seen_at <= t - 900) {
    const activity = sql(
      env.DB,
      "UPDATE auth_sessions SET last_seen_at=? WHERE token_hash=? AND expires_at>? AND (last_seen_at IS NULL OR last_seen_at<=?)",
      t,
      token,
      t,
      t - 900,
    );
    // Recent device activity is display metadata, not an authentication
    // proof. A lock must not reject a session already verified by the query
    // above. Do not weaken credential checks or transactional business writes.
    try {
      if (typeof activity.tryRun === "function") await activity.tryRun();
      else await activity.run();
    } catch {
      console.warn("Session activity update unavailable");
    }
  }
  return exposed(user);
}
// A credential change and new session are committed in the same transaction.
// The unique password hash also guards concurrent login/reset attempts.
function putSession(db, tokenHash, id, passHash, version) {
  return sql(
    db,
    `INSERT INTO auth_sessions (token_hash,user_id,version,expires_at,session_id,created_at,last_seen_at)
    SELECT ?,id,auth_version,?,?,?,? FROM users WHERE id=? AND password_hash=? AND auth_version=?`,
    tokenHash,
    now() + SESSION_TTL,
    hex(bytes(16)),
    now(),
    now(),
    id,
    passHash,
    version,
  );
}
function pruneSessions(db,id,newToken) {
  const t=now();
  // Only a successful new login can evict older sessions; retain the new
  // session plus at most the most recently used 19 active sessions.
  return sql(db,`DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?
    AND EXISTS(SELECT 1 FROM auth_sessions current WHERE current.user_id=? AND current.token_hash=?)
    AND (expires_at<=? OR version<> (SELECT auth_version FROM users WHERE id=?) OR token_hash NOT IN (
      SELECT token_hash FROM auth_sessions WHERE user_id=? AND token_hash<>? AND expires_at>? AND version=(SELECT auth_version FROM users WHERE id=?)
      ORDER BY last_seen_at DESC,created_at DESC,rowid DESC LIMIT ?))`,
    id,newToken,id,newToken,t,id,id,newToken,t,id,MAX_ACTIVE_SESSIONS-1);
}
async function throttleLogin(req,env,scope,email){
  const network=clientNetwork(req,env),recovery=scope==='recover';
  const window=recovery?1800:900,networkMax=recovery?16:50,pairMax=recovery?6:8,globalMax=recovery?24:40;
  // A single network cannot exhaust the budget for a mailbox across all
  // networks. The additional global mailbox budget still bounds distributed attempts.
  return rateLimit(env,[
    {scope:'auth:'+scope+':network',identity:network,window,max:networkMax},
    {scope:'auth:'+scope+':pair',identity:[network,email],window,max:pairMax},
    {scope:'auth:'+scope+':account-v2',identity:email,window,max:globalMax}
  ]);
}
async function throttle(req, env, scope, identity, span, ipCap, userCap) {
  return rateLimit(env, [
    {
      scope: "auth:" + scope + ":network",
      identity: clientNetwork(req, env),
      window: span,
      max: ipCap,
    },
    ...(identity
      ? [
          {
            scope: "auth:" + scope + ":account",
            identity,
            window: span,
            max: userCap,
          },
        ]
      : []),
  ]);
}
function secureMutation(req) {
  const origin = req.headers.get("origin"),
    site = req.headers.get("sec-fetch-site");
  if ((origin && origin !== new URL(req.url).origin) || site === "cross-site")
    fail(403, "请从本站页面操作。", "origin_denied");
  const type = req.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (type !== "application/json")
    fail(415, "请求格式须为 JSON。", "invalid_content_type");
}
async function body(req) {
  const data = await readJSON(req);
  if (!data || Array.isArray(data) || typeof data !== "object")
    fail(400, "请求格式不正确。", "invalid_body");
  return data;
}
const success = (req, data, token, status = 200) =>
  json(data, status, {
    "Set-Cookie": tokenCookie(req, token),
    "Cache-Control": "no-store",
  });

export async function auth(req, env, ctx) {
  const p = new URL(req.url).pathname,
    method = req.method,
    db = env.DB;
  if (p === "/api/me" && method === "GET")
    return json({ user: ctx.user ?? null }, 200, {
      "Cache-Control": "no-store",
    });
  const paths = [
    "register",
    "login",
    "recover",
    "logout",
    "password",
    "account",
    "recovery-code",
  ];
  const op = p.startsWith("/api/auth/") ? p.slice(10) : "";
  if (!paths.includes(op)) return null;
  if (method !== (op === "account" ? "DELETE" : "POST"))
    fail(405, "不支持此请求方式。", "method_not_allowed");
  secureMutation(req);
  if (op === "logout") {
    const token = await principalToken(req);
    if (token)
      await sql(
        db,
        "DELETE FROM auth_sessions WHERE token_hash=?",
        token,
      ).run();
    // The request's session has already been revoked. A delayed response
    // must not clear a newer browser cookie from another signed-in account.
    // Legacy clients retain their existing cookie-clearing behavior.
    return json({ ok: true }, 200, {
      ...(ctx.modernContext ? {} : {"Set-Cookie": tokenCookie(req, "", 0)}),
      "Cache-Control": "no-store",
    });
  }
  const b = await body(req);
  if (["register", "login", "recover"].includes(op)) {
    const email = emailInput(b.email);
    if(op==='register')await throttle(req,env,op,email,3600,12,4);
    else await throttleLogin(req,env,op,email);
    const password = passwordInput(b.password, op !== "login");
    const token = hex(bytes(32)),
      tokenHash = await hash(token);
    if (op === "register") {
      const name = nameInput(b.name);
      await checkNewPassword(password, { email, name });
      const id = hex(bytes(16)),
        salt = hex(bytes(16)),
        recoveryCode = newRecovery();
      const passHash = await derive(password, salt);
      const recHash = await hash(normRecovery(recoveryCode));
      // A conflict inserts neither a duplicate identity nor a session pointing at the existing one.
      const res = await db.batch([
        sql(
          db,
          "INSERT INTO users (id,email,name,password_salt,password_hash,password_rounds,recovery_hash,created_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING",
          id,
          email,
          name,
          salt,
          passHash,
          ROUNDS,
          recHash,
          now(),
        ),
        putSession(db, tokenHash, id, passHash, 1),
      ]);
      if (!res[0].meta.changes)
        fail(
          409,
          "此邮箱无法注册。可尝试登录或使用恢复码。",
          "registration_unavailable",
        );
      return success(
        req,
        { user: { id, email, name }, recoveryCode },
        token,
        201,
      );
    }
    const u = await row(db, "SELECT * FROM users WHERE email=?", email);
    if (op === "login") {
      if (!(await checkPassword(u, password))) deny();
      const res = await db.batch([
        putSession(db,tokenHash,u.id,u.password_hash,u.auth_version),
        pruneSessions(db,u.id,tokenHash)
      ]);
      if (!res[0].meta.changes) deny();
      return success(req, { user: exposed(u) }, token);
    }
    const submitted = await hash(normRecovery(b.recoveryCode)),
      match = equalFixed(submitted, u?.recovery_hash ?? "0".repeat(64));
    if (!match || !u) recoveryFail();
    await checkNewPassword(password, u);
    const salt = hex(bytes(16)),
      passHash = await derive(password, salt),
      recoveryCode = newRecovery(),
      newRecHash = await hash(normRecovery(recoveryCode));
    const next = u.auth_version + 1;
    const res = await db.batch([
      sql(
        db,
        "UPDATE users SET password_salt=?, password_hash=?, password_rounds=?, recovery_hash=?, auth_version=? WHERE id=? AND auth_version=? AND recovery_hash=?",
        salt,
        passHash,
        ROUNDS,
        newRecHash,
        next,
        u.id,
        u.auth_version,
        submitted,
      ),
      sql(
        db,
        "DELETE FROM auth_sessions WHERE user_id=? AND version<? AND EXISTS (SELECT 1 FROM users WHERE id=? AND password_hash=?)",
        u.id,
        next,
        u.id,
        passHash,
      ),
      putSession(db, tokenHash, u.id, passHash, next),
    ]);
    if (!res[0].meta.changes) recoveryFail();
    return success(req, { user: exposed(u), recoveryCode }, token);
  }
  if (!ctx.user) noSession();
  await throttle(req, env, op, ctx.user.id, 900, 40, 10);
  const u = await row(db, "SELECT * FROM users WHERE id=?", ctx.user.id);
  const current = passwordInput(
    op === "password" ? b.currentPassword : b.password,
    false,
  );
  if (!(await checkPassword(u, current))) deny();
  if (op === "account") {
    const res = await sql(
      db,
      "DELETE FROM users WHERE id=? AND auth_version=?",
      u.id,
      u.auth_version,
    ).run();
    if (!res.meta.changes) noSession();
    // The request's session has already been revoked. A delayed response
    // must not clear a newer browser cookie from another signed-in account.
    // Legacy clients retain their existing cookie-clearing behavior.
    return json({ ok: true }, 200, {
      ...(ctx.modernContext ? {} : {"Set-Cookie": tokenCookie(req, "", 0)}),
      "Cache-Control": "no-store",
    });
  }
  if (op === "recovery-code") {
    const recoveryCode = newRecovery(),
      recHash = await hash(normRecovery(recoveryCode));
    const res = await sql(
      db,
      "UPDATE users SET recovery_hash=? WHERE id=? AND auth_version=? AND password_hash=? AND recovery_hash=?",
      recHash,
      u.id,
      u.auth_version,
      u.password_hash,
      u.recovery_hash,
    ).run();
    if (!res.meta.changes)
      fail(409, "恢复码已更新，请重新操作。", "recovery_conflict");
    return json({ recoveryCode });
  }
  const password = passwordInput(b.password);
  if (password === current)
    fail(400, "新密码须与当前密码不同。", "same_password");
  await checkNewPassword(password, u);
  const salt = hex(bytes(16)),
    passHash = await derive(password, salt),
    next = u.auth_version + 1;
  const token = hex(bytes(32)),
    tokenHash = await hash(token);
  const res = await db.batch([
    sql(
      db,
      "UPDATE users SET password_salt=?, password_hash=?, password_rounds=?, auth_version=? WHERE id=? AND auth_version=? AND password_hash=?",
      salt,
      passHash,
      ROUNDS,
      next,
      u.id,
      u.auth_version,
      u.password_hash,
    ),
    sql(
      db,
      "DELETE FROM auth_sessions WHERE user_id=? AND version<? AND EXISTS (SELECT 1 FROM users WHERE id=? AND password_hash=?)",
      u.id,
      next,
      u.id,
      passHash,
    ),
    putSession(db, tokenHash, u.id, passHash, next),
  ]);
  if (!res[0].meta.changes) noSession();
  return success(req, { ok: true }, token);
}

export {
  nameInput,
  passwordInput,
  checkPassword,
  principalToken,
  tokenCookie,
  throttle,
  secureMutation,
};
