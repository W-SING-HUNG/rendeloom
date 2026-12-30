export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function fail(status, message, code) {
  throw new HttpError(status, message, code);
}
export function json(data, status = 200, headers = {}) {
  const h = new Headers(headers);
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: h });
}
export async function readJSON(req, { maxBytes = 32768, allowEmpty = false } = {}) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") || ""))
    fail(415, "请使用 JSON 格式提交。", "invalid_type");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 128 * 1024) throw new Error("Invalid JSON request limit");
  const cap = maxBytes;
  if (Number(req.headers.get("content-length") || 0) > cap)
    fail(413, "提交内容过长。", "too_large");
  let bytes = 0,
    data = "";
  const reader = req.body?.getReader();
  if (!reader) {
    if (allowEmpty) return {};
    fail(400, "请求内容不能为空。", "invalid_json");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) {
        await reader.cancel();
        fail(413, "提交内容过长。", "too_large");
      }
      try { data += decoder.decode(value, { stream: true }); } catch { await reader.cancel(); fail(400, "请求内容无法读取。", "invalid_json"); }
    }
    try { data += decoder.decode(); } catch { fail(400, "请求内容无法读取。", "invalid_json"); }
  } finally {
    reader.releaseLock();
  }
  if (allowEmpty && bytes === 0) return {};
  let o;
  try {
    o = JSON.parse(data);
  } catch {
    fail(400, "请求内容无法读取。", "invalid_json");
  }
  if (!o || Array.isArray(o) || typeof o !== "object")
    fail(400, "请求内容格式不正确。", "invalid_json");
  return o;
}
export function randomId(bytes = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function cookie(req, name) {
  for (const item of (req.headers.get("cookie") || "").split(";")) {
    const i = item.indexOf("=");
    if (i < 0 || item.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(item.slice(i + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}
