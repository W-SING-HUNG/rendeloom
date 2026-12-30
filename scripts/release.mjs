import { sourceFiles, history as historical } from "../server/distribution.mjs";
import { readFile, writeFile, realpath, lstat, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const meta = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
if (meta.name !== "rendeloom" || !/^\d+\.\d+\.\d+$/.test(meta.version))
  throw Error("Invalid source identity.");
const prefix = meta.name + "-" + meta.version;
const files = [...sourceFiles];
const physicalRoot = await realpath(root);
for (const name of files) {
  if (!/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith("/") || name.split("/").some(s => !s || s === "." || s === ".."))
    throw Error("Invalid path in distribution manifest: " + name);
  const path = join(physicalRoot, name);
  if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw Error("Expected a regular source file: " + name);
}
if (new Set(files).size !== files.length) throw Error("Duplicate file in distribution manifest.");
if (
  !files.includes("src/auth.mjs") ||
  !files.includes("src/polls.mjs") ||
  !files.includes("public/app.js")
)
  throw Error("Source tree incomplete.");
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc(b) {
  let c = 0xffffffff;
  for (const n of b) c = table[(c ^ n) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const local = [],
  central = [];
let offset = 0,
  total = 0;
for (const name of files.sort()) {
  const filename = Buffer.from(prefix + "/" + name),
    raw = await readFile(join(root, name)),
    body = deflateRawSync(raw, { level: 9 }),
    sum = crc(raw);
  // Standard ZIP32, deterministic 1980-01-01 00:00 UTC, UTF-8 filenames.
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0x800, 6);
  h.writeUInt16LE(8, 8);
  h.writeUInt16LE(33, 12);
  h.writeUInt32LE(sum, 14);
  h.writeUInt32LE(body.length, 18);
  h.writeUInt32LE(raw.length, 22);
  h.writeUInt16LE(filename.length, 26);
  local.push(h, filename, body);
  const c = Buffer.alloc(46);
  c.writeUInt32LE(0x02014b50);
  c.writeUInt16LE(20, 4);
  c.writeUInt16LE(20, 6);
  c.writeUInt16LE(0x800, 8);
  c.writeUInt16LE(8, 10);
  c.writeUInt16LE(33, 14);
  c.writeUInt32LE(sum, 16);
  c.writeUInt32LE(body.length, 20);
  c.writeUInt32LE(raw.length, 24);
  c.writeUInt16LE(filename.length, 28);
  c.writeUInt32LE(offset, 42);
  central.push(c, filename);
  total += c.length + filename.length;
  offset += h.length + filename.length + body.length;
}
const e = Buffer.alloc(22);
e.writeUInt32LE(0x06054b50);
e.writeUInt16LE(files.length, 8);
e.writeUInt16LE(files.length, 10);
e.writeUInt32LE(total, 12);
e.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...local, ...central, e]),
  sha = createHash("sha256").update(zip).digest("hex"),
  out = join(root, "public/downloads");
const currentManifest = sha + "  " + prefix + ".zip\n";
// The first public release linked its unversioned integrity manifest directly.
// Keep that published contract when carrying its verified archive into a site.
const archives = [];
for (const [version, key, digest] of historical) {
  const name = meta.name + "-" + version + ".zip", supplied = process.env[key];
  let bytes;
  try {
    bytes = await readFile(supplied ? resolve(supplied) : join(out, name));
  } catch (error) {
    if (supplied || error.code !== "ENOENT") throw error;
    continue;
  }
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error("Archive does not match the published " + version + " distribution.");
  archives.push({version, name, bytes, manifest: digest + "  " + name + "\n"});
}
await mkdir(out, { recursive: true });
await writeFile(join(out, prefix + ".zip"), zip);
await writeFile(join(out, "SHA256SUMS-" + meta.version + ".txt"), currentManifest);
for (const {version, name, bytes, manifest} of archives) {
  await writeFile(join(out, name), bytes);
  await writeFile(join(out, "SHA256SUMS-" + version + ".txt"), manifest);
}
await writeFile(join(out, "SHA256SUMS.txt"), archives.find(item => item.version === "1.6.0")?.manifest || currentManifest);
console.log(
  "Wrote " +
    prefix +
    ".zip (" +
    files.length +
    " files, " +
    zip.length +
    " bytes)\nSHA-256: " +
    sha,
);
