import { createServer } from "node:http";
import { clientAddressResolver } from "./client-ip.mjs";
import { Readable, pipeline } from "node:stream";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./database.mjs";
import { privateDataPath } from "./private-path.mjs";
import { diskAssets } from "./assets.mjs";
import { createWorker } from "../src/worker.mjs";

// Private database files, including SQLite journal sidecars, are owner-only on Unix.
if (process.platform !== "win32") process.umask(0o077);
const root = fileURLToPath(new URL("../", import.meta.url));
let databasePath, assets;
try {
  databasePath = await privateDataPath(
    process.env.DATABASE_PATH || resolve(root, "data/rendeloom.sqlite"),
    { journals: true, singleLink: true },
  );
  assets = await diskAssets(resolve(root, "public"));
} catch (error) {
  console.error(error.code ? "Could not prepare the installation (" + error.code + ")." : error.message);
  process.exit(1);
}
const db = openDatabase(databasePath);
const app = createWorker(assets);
const host = process.env.HOST || "127.0.0.1",
  port = Number(process.env.PORT || 3000);
const origin = process.env.PUBLIC_ORIGIN
  ? new URL(process.env.PUBLIC_ORIGIN).origin
  : null;
const resolveClient = clientAddressResolver(process.env.TRUSTED_PROXY_IP);
const server = createServer(async (input, output) => {
  try {
    const url = origin || "http://" + (input.headers.host || "localhost");
    if (!input.url.startsWith("/") || input.url.startsWith("//")) {
      output.writeHead(400).end();
      return;
    }
    const headers = new Headers();
    for (const [key, v] of Object.entries(input.headers))
      if (v != null)
        for (const value of Array.isArray(v) ? v : [v])
          headers.append(key, value);
    const clientIP = resolveClient(
      input.socket.remoteAddress,
      input.headers["x-real-ip"],
    );
    headers.set("cf-connecting-ip", clientIP);
    const opts = { method: input.method, headers };
    if (!["GET", "HEAD"].includes(input.method)) {
      opts.body = Readable.toWeb(input);
      opts.duplex = "half";
    }
    const req = new Request(new URL(input.url, url), opts),
      res = await app.fetch(
        req,
        { DB: db, CLIENT_IP: clientIP },
        { waitUntil: (p) => p.catch(() => {}) },
      );
    for (const [k, v] of res.headers)
      if (k !== "set-cookie") output.setHeader(k, v);
    const cookies = res.headers.getSetCookie();
    if (cookies.length) output.setHeader("set-cookie", cookies);
    output.statusCode = res.status;
    if (!res.body) output.end();
    else if (output.destroyed) await res.body.cancel();
    else {
      // Closing the socket also cancels the response body and its file handle.
      pipeline(Readable.fromWeb(res.body), output, () => {});
    }
  } catch {
    if (!output.headersSent) output.writeHead(400);
    output.end();
  }
});
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.listen(port, host, () =>
  console.log(
    "RendeLoom listening on http://" + host + ":" + server.address().port,
  ),
);
function stop() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
