import { readFile, writeFile, readdir, lstat, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const meta = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
if (meta.name !== "rendeloom" || !/^\d+\.\d+\.\d+$/.test(meta.version))
  throw Error("Invalid source identity.");
const prefix = meta.name + "-" + meta.version,
  files = [];
const explicit = [
  ".gitignore",
  ".gitattributes",
  ".dockerignore",
  ".github/workflows/verify.yml",
  ".github/workflows/browser.yml",
  ".github/workflows/release.yml",
  ".github/dependabot.yml",
  ".github/ISSUE_TEMPLATE/bug.yml",
  ".github/ISSUE_TEMPLATE/feature.yml",
  ".github/ISSUE_TEMPLATE/config.yml",
  ".github/PULL_REQUEST_TEMPLATE.md",
  "Dockerfile",
  "compose.yaml",
  "LICENSE",
  "README.md",
  "README.en.md",
  "CODE_OF_CONDUCT.md",
  "SECURITY.md",
  "CONTRIBUTING.md",
  "package.json",
];
const dirs = ["docs", "drizzle", "public", "scripts", "server", "src", "tests"];
async function visit(name) {
  const path = join(root, name),
    st = await lstat(path);
  if (st.isSymbolicLink()) throw Error("Symlink not allowed: " + name);
  if (st.isDirectory()) {
    for (const e of (await readdir(path)).sort()) {
      if (
        e.startsWith(".") ||
        e === "downloads" ||
        e === "node_modules" ||
        e === "__pycache__" ||
        e === "data" ||
        e === "dist"
      )
        continue;
      await visit(name + "/" + e);
    }
  } else if (st.isFile()) {
    if (
      !explicit.includes(name) &&
      !/\.(?:mjs|js|md|sql|html|css|json|svg|png|webp|txt|sh|yml|yaml|woff2|webmanifest|py)$/.test(
        name,
      )
    )
      throw Error("Unexpected file type: " + name);
    files.push(name);
  }
}
for (const file of explicit) await visit(file);
for (const dir of dirs) await visit(dir);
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
const historical = [
  ["1.6.0", "RENDELOOM_LEGACY_160", "e1d6c96f91993820240db6590cbbbbe54b9154e307b63d2a92217659aed88fb7"],
  ["1.6.1", "RENDELOOM_LEGACY_161", "03bd186988368321584fcaf7c07aec1c3a27183171744b565fe324acf49ca888"],
];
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
