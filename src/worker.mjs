import { details } from "./details.mjs";
import { lifecycle } from "./lifecycle.mjs";
import { candidates } from "./candidates.mjs";
import { busy } from "./busy.mjs";
import { inbox } from "./inbox.mjs";
import { series } from "./series.mjs";
import { workspaces } from "./workspaces.mjs";
import { account } from "./account.mjs";
import { personalCalendar } from "./personal-calendar.mjs";
import {
  calendarSubscription,
  calendarFeed,
} from "./calendar-subscription.mjs";
import { localizedError } from "./error-locales.mjs";
import { bookings } from "./bookings.mjs";
import { auth } from "./auth.mjs";
import { resolveAccountContext } from "./account-context.mjs";
import { polls } from "./polls.mjs";
import { json, fail, HttpError } from "./http.mjs";

const security = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'none'; form-action 'self'; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; manifest-src 'self'; media-src 'none'",
};
const views =
  /^\/(?:|login|register|dashboard|new|account|recover|demo|calendar|busy|inbox|series(?:\/new)?|appointment-types|availability|bookings|workspaces|(?:p|s|book|booking|join|workspaces)\/[A-Za-z0-9_-]{8,300})\/?$/;
const publicReaders = ["/guide", "/opensource", "/privacy", "/terms"];
const xmlEscape = (value) =>
  String(value).replace(
    /[&"<>']/g,
    (c) =>
      ({
        "&": "&amp;",
        '"': "&quot;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
      })[c],
  );
function alternatePages(url) {
  const path = url.pathname;
  if (path === "/")
    return {
      zh: "/",
      en: "/?lang=en",
      canonical: url.searchParams.get("lang") === "en" ? "/?lang=en" : "/",
    };
  const zh = path.startsWith("/en/") ? path.slice(3) : path;
  if (!publicReaders.includes(zh)) return null;
  return { zh, en: "/en" + zh, canonical: path };
}
function addPublicMetadata(source, url) {
  const routes = alternatePages(url);
  if (!routes) return source;
  const absolute = (path) => xmlEscape(url.origin + path);
  const markup =
    '<link rel="canonical" href="' +
    absolute(routes.canonical) +
    '">' +
    '<link rel="alternate" hreflang="zh-CN" href="' +
    absolute(routes.zh) +
    '">' +
    '<link rel="alternate" hreflang="en" href="' +
    absolute(routes.en) +
    '">' +
    '<link rel="alternate" hreflang="x-default" href="' +
    absolute(routes.zh) +
    '">';
  return source.replace("</head>", markup + "</head>");
}
function sitemap(url) {
  const routes = [
    "/",
    "/?lang=en",
    ...publicReaders.flatMap((p) => [p, "/en" + p]),
  ];
  return (
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    routes
      .map(
        (path) => "<url><loc>" + xmlEscape(url.origin + path) + "</loc></url>",
      )
      .join("") +
    "</urlset>"
  );
}
function annotate(r, req) {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(security)) h.set(k, v);
  if (new URL(req.url).protocol === "https:")
    h.set("Strict-Transport-Security", "max-age=31536000");
  if (!h.has("Cache-Control")) h.set("Cache-Control", "no-store");
  if (
    /^\/(?:p\/|s\/|book\/|booking\/|join\/|feed\/|api\/|(?:login|register|new|account|dashboard|recover|calendar|busy|inbox|series|workspaces|availability|appointment-types|bookings)(?:\/|$))/.test(
      new URL(req.url).pathname,
    )
  )
    h.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return new Response(req.method === "HEAD" ? null : r.body, {
    status: r.status,
    headers: h,
  });
}
export function createWorker(assets) {
  return {
    async fetch(req, env, execCtx) {
      const u = new URL(req.url);
      async function route() {
        if (u.pathname === "/healthz" && ["GET", "HEAD"].includes(req.method)) {
          try {
            const schema = await env.DB.prepare(
              "SELECT (SELECT id FROM users LIMIT 1) AS u, (SELECT id FROM polls LIMIT 1) AS p, (SELECT candidate_revision FROM polls LIMIT 1) AS poll_revision, (SELECT withdrawn_slots FROM polls LIMIT 1) AS poll_history, (SELECT id FROM ballots LIMIT 1) AS b, (SELECT token_hash FROM auth_sessions LIMIT 1) AS s, (SELECT bucket FROM auth_limits LIMIT 1) AS l, (SELECT name FROM auth_settings LIMIT 1) AS a, (SELECT id FROM series LIMIT 1) AS series, (SELECT candidate_revision FROM series LIMIT 1) AS series_revision, (SELECT withdrawn_slots FROM series LIMIT 1) AS series_history, (SELECT id FROM workspaces LIMIT 1) AS workspaces, (SELECT id FROM bookings LIMIT 1) AS bookings, (SELECT id FROM busy_blocks LIMIT 1) AS busy, (SELECT id FROM inbox_items LIMIT 1) AS inbox, (SELECT user_id FROM workspace_members LIMIT 1) AS members, (SELECT id FROM workspace_invites LIMIT 1) AS invites, (SELECT id FROM series_ballots LIMIT 1) AS series_ballots, (SELECT token_hash || source_key || target_key || expires_at || consumed_at || ballot_id FROM poll_response_transfers LIMIT 1) AS poll_response_transfers, (SELECT token_hash || source_key || target_key || expires_at || consumed_at || ballot_id FROM series_response_transfers LIMIT 1) AS series_response_transfers, (SELECT count(*) FROM sqlite_schema WHERE type='trigger' AND name IN ('poll_response_transfers_consume','series_response_transfers_consume')) AS transfer_triggers, (SELECT owner_id FROM availability_profiles LIMIT 1) AS availability, (SELECT id FROM appointment_types LIMIT 1) AS appointment_types, (SELECT block_id FROM busy_intervals LIMIT 1) AS busy_intervals, (SELECT owner_id FROM calendar_subscriptions LIMIT 1) AS calendar_subscriptions",
            ).first();
            if (Number(schema?.transfer_triggers) !== 2) return json({status:"unavailable"},503);
            return json({ status: "ok" });
          } catch {
            return json({ status: "unavailable" }, 503);
          }
        }
        if (u.pathname.startsWith("/feed/")) return calendarFeed(req, env);
        if (u.pathname.startsWith("/api/")) {
          if (!["GET", "POST", "PUT", "DELETE"].includes(req.method))
            fail(405, "此操作不受支持。", "method_not_allowed");
          if (req.method !== "GET") {
            const origin = req.headers.get("origin");
            if (
              (origin !== null && origin !== u.origin) ||
              req.headers.get("sec-fetch-site") === "cross-site"
            )
              fail(403, "请从本站重新操作。", "invalid_origin");
            if (
              !/^application\/json(?:\s*;|$)/i.test(
                req.headers.get("content-type") || "",
              )
            )
              fail(415, "请使用 JSON 格式提交。", "invalid_type");
          }
          const scope = await resolveAccountContext(req,env);
          const ctx = {user:scope.user,accountMode:scope.mode,modernContext:scope.modern,execCtx};
          const result = (
            (await auth(req, env, ctx)) ||
            (await workspaces(req, env, ctx)) ||
            (await account(req, env, ctx)) ||
            (await details(req, env, ctx)) ||
            (await lifecycle(req, env, ctx)) ||
            (await candidates(req, env, ctx)) ||
            (await polls(req, env, ctx)) ||
            (await series(req, env, ctx)) ||
            (await bookings(req, env, ctx)) ||
            (await calendarSubscription(req, env, ctx)) ||
            (await personalCalendar(req, env, ctx)) ||
            (await busy(req, env, ctx)) ||
            (await inbox(req, env, ctx)) ||
            json(
              {
                error: localizedError(req, {
                  message: "没有这个接口。",
                  code: "not_found",
                }),
                code: "not_found",
              },
              404,
            )
          );
          // Only successful explicitly scoped reads/writes disclose which
          // account (or none) authorized this particular response. Never
          // reveal a different account in a precondition error.
          if(scope.tag!==null && result.ok){
            const headers=new Headers(result.headers);
            headers.set("X-RL-Account",scope.tag);
            return new Response(result.body,{status:result.status,headers});
          }
          return result;
        }
        if (!["GET", "HEAD"].includes(req.method))
          fail(405, "此操作不受支持。", "method_not_allowed");
        if (u.pathname === "/sitemap.xml")
          return new Response(sitemap(u), {
            headers: {
              "Content-Type": "application/xml; charset=utf-8",
              "Cache-Control": "public, max-age=300",
            },
          });
        if (u.pathname === "/robots.txt") {
          const rules = await assets("/robots.txt");
          return new Response(
            (rules ? await rules.text() : "User-agent: *\n").trimEnd() +
              "\nSitemap: " +
              u.origin +
              "/sitemap.xml\n",
            {
              headers: {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "public, max-age=300",
              },
            },
          );
        }
        let path = u.pathname;
        if (/^\/en\/(guide|privacy|terms|opensource)$/.test(path))
          path = "/" + path.split("/").at(-1) + ".en.html";
        else if (
          path === "/privacy" ||
          path === "/terms" ||
          path === "/guide" ||
          path === "/opensource"
        )
          path += ".html";
        else if (views.test(path)) path = "/index.html";
        const asset = await assets(path);
        if (asset && path === "/index.html") {
          // A shared link previews the brand, never an activity title, location, or participant.
          const origin = u.origin.replace(
            /[&"<>']/g,
            (c) =>
              ({
                "&": "&amp;",
                '"': "&quot;",
                "<": "&lt;",
                ">": "&gt;",
                "'": "&#39;",
              })[c],
          );
          let source = await asset.text();
          if (u.searchParams.get("lang") === "en") {
            const replacements = [
              ['lang="zh-CN"', 'lang="en"'],
              ['content="zh_CN"', 'content="en_US"'],
              [
                "RendeLoom 帮你找到大家都合适的时间。发起邀约，分享链接，收集意向，一起定下日期。",
                "RendeLoom helps you find a time that works for everyone. Create a poll, share a link and decide together.",
              ],
              ["RendeLoom · 一起定时间", "RendeLoom · Find a time together"],
              [
                "朋友、家人和团队，用一个链接找到大家都方便的时间。",
                "Friends, families and teams can find a convenient time with one link.",
              ],
              [
                "RendeLoom：好时间，一起定。三条时间带在同一个点相遇。",
                "RendeLoom: find a time together. Three timelines meet at one point.",
              ],
              [
                "RendeLoom：好时间，一起定。",
                "RendeLoom: find a time together.",
              ],
              ["跳到主要内容", "Skip to main content"],
              ["正在打开 RendeLoom…", "Opening RendeLoom…"],
            ];
            for (const [zh, en] of replacements)
              source = source.replaceAll(zh, en);
          }
          return new Response(
            addPublicMetadata(source, u).replaceAll(
              'content="/share-card.png"',
              'content="' +
                origin +
                (u.searchParams.get("lang") === "en"
                  ? '/share-card-en.png"'
                  : '/share-card.png"'),
            ),
            { headers: asset.headers },
          );
        }
        if (asset && alternatePages(u))
          return new Response(addPublicMetadata(await asset.text(), u), {
            headers: asset.headers,
          });
        if (asset) {
          const tag = asset.headers.get("etag");
          const requested = req.headers.get("if-none-match");
          // Only byte-stable public assets carry validators. HTML above is
          // rendered for the host and language; account/API responses are private.
          if (tag && requested && (requested.trim() === "*" ||
              requested.split(",").some(value => value.trim().replace(/^W\//,"") === tag.replace(/^W\//,"")))) {
            return new Response(null, { status: 304, headers: {
              "ETag": tag, "Cache-Control": asset.headers.get("cache-control") || "no-cache"
            }});
          }
          return asset;
        }
        const missing = await assets(
          (u.searchParams.get("lang") === "en" || (!u.searchParams.has("lang") && (u.pathname === "/en" || u.pathname.startsWith("/en/"))))
            ? "/not-found.en.html"
            : "/not-found.html",
        );
        return new Response(missing?.body || "Not found", {
          status: 404,
          headers: missing?.headers || {
            "Content-Type": "text/plain; charset=utf-8",
          },
        });
      }
      try {
        return annotate(await route(), req);
      } catch (e) {
        if (e instanceof HttpError)
          return annotate(
            json(
              {
                error: localizedError(req, e),
                ...(e.code ? { code: e.code } : {}),
              },
              e.status,
              e.headers,
            ),
            req,
          );
        console.error("request failed", e?.name || "Error");
        return annotate(
          json(
            {
              error: localizedError(req, {
                message: "暂时无法处理，请稍后重试。",
                code: "server_error",
              }),
              code: "server_error",
            },
            500,
          ),
          req,
        );
      }
    },
  };
}
