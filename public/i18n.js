const storageKey = "rendeloom-language";
function normalize(value) {
  const code = String(value || "").toLowerCase();
  if (code === "en") return "en";
  if (code === "zh" || code === "zh-cn") return "zh-CN";
  return null;
}
export function resolveLocale(query, stored) {
  const explicit = normalize(new URLSearchParams(query || "").get("lang"));
  return explicit || normalize(stored) || "zh-CN";
}
function initialLanguage() {
  let stored = null,
    query = "";
  try {
    stored = globalThis.localStorage?.getItem(storageKey);
  } catch {}
  try {
    query = globalThis.location?.search || "";
  } catch {}
  const chosen = resolveLocale(query, stored);
  if (normalize(new URLSearchParams(query).get("lang")))
    try {
      globalThis.localStorage?.setItem(storageKey, chosen);
    } catch {}
  return chosen;
}
let current = initialLanguage();
export function locale() {
  return current;
}
export function t(zh, en) {
  return current === "en" ? en : zh;
}
// Static catalogues are constructed lazily for each active interface language.
export function localizedValues(build) {
  const values = new Map();
  return () => {
    if (!values.has(current)) values.set(current, build());
    return values.get(current);
  };
}
export function setLocale(value, { inPlace = false } = {}) {
  const selected = normalize(value);
  if (!selected) return false;
  current = selected;
  try {
    globalThis.localStorage?.setItem(storageKey, selected);
  } catch {}
  if (typeof window !== "undefined") {
    const url = new URL(location.href);
    url.searchParams.set("lang", selected === "en" ? "en" : "zh");
    if (inPlace) history.replaceState(history.state, "", url.href);
    else location.replace(url.href);
  }
  return true;
}
export function localizedLink(path) {
  return current === "en" &&
    ["/guide", "/privacy", "/terms", "/opensource"].includes(path)
    ? "/en" + path
    : path;
}
export function explicitLocale(query) {
  return normalize(new URLSearchParams(query || "").get("lang"));
}
export function publicLink(path) {
  const origin = globalThis.location?.origin;
  if (
    !origin ||
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//")
  )
    throw Error(t("链接格式不正确。", "Invalid link."));
  const url = new URL(path, origin);
  if (url.origin !== origin)
    throw Error(t("链接格式不正确。", "Invalid link."));
  if (current === "en") url.searchParams.set("lang", "en");
  else url.searchParams.delete("lang");
  return url.href;
}
